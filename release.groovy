#!groovy
@Library('cve-checks') _

def releaseMode = params.betaRelease ? 'beta' : 'release'

pipeline {
  agent {
    kubernetes {
      yamlFile 'release.yaml'
      defaultContainer 'java-build'
    }
  }
  options {
    timeout(time: 30, unit: 'MINUTES')
    buildDiscarder(logRotator(numToKeepStr: '3'))
    disableConcurrentBuilds()
    ansiColor('xterm')
  }
  parameters {
    string(name: 'releaseVersion', defaultValue: '2.2.x', description: 'Please provide the release version.')
    string(name: 'developmentVersion', defaultValue: '2.2.x-SNAPSHOT', description: 'Please provide the next development version.')
    booleanParam(name: 'betaRelease', defaultValue: true, description: 'Create a beta release, this just builds and archives the artifacts')
  }
  environment {
    MAVEN_ARGS = '-Dstyle.color=always --no-transfer-progress'
    MAVEN_READONLY = credentials('maven-readonly')
    MAVEN_USERNAME = "${env.MAVEN_READONLY_USR}"
    MAVEN_PASSWORD = "${env.MAVEN_READONLY_PSW}"
    // The nodejs-build image's corepack pnpm wrapper self-authenticates to Artifactory from these.
    NPM_READONLY = credentials('npm-readonly')
    NPM_USERNAME = "${env.NPM_READONLY_USR}"
    NPM_PASSWORD = "${env.NPM_READONLY_PSW}"
  }
  stages {
    stage('Prepare release') {
      steps {
        buildName "#$BUILD_NUMBER - ${params.releaseVersion}"

        pwsh "./scripts/release.ps1 -Phase Prepare -Mode ${releaseMode} -Build ${BUILD_NUMBER} -ReleaseVersion ${params.releaseVersion}"

        script {
          env.RELEASE_VERSION = readFile('_release/version').trim()
          buildName "#$BUILD_NUMBER - ${env.RELEASE_VERSION}"
        }
      }
    }
    stage('Build') {
      steps {
        // The frontend builds in nodejs-build; release.ps1 runs in java-build (Maven, pwsh), which has no Node.
        container('nodejs-build') {
          sh 'pnpm install --frozen-lockfile --ignore-scripts'
          // The runtime build goes into the jar and the zip, the standalone build into the -standalone zip.
          sh 'pnpm run build:runtime --progress=false'
          sh 'pnpm run build:standalone --progress=false'
          sh 'pnpm sbom --sbom-format cyclonedx --sbom-spec-version 1.6 --sbom-type application --prod --no-optional ' +
            '--fail-if-no-match --filter-prod "blueriq-material..." --out material-theme-sbom-cyclonedx.json'
        }
      }
    }
    stage('Package') {
      steps {
        pwsh "./scripts/release.ps1 -Phase Package -Mode ${releaseMode} -Build ${BUILD_NUMBER}"
      }
    }
    stage('Documentation') {
      steps {
        // After Package: compodoc writes into dist/docs, and Maven packages everything in dist/.
        container('nodejs-build') {
          sh 'pnpm run docs --silent --name "@blueriq/material - $RELEASE_VERSION"'
        }
      }
    }
    stage('Archive artifacts') {
      steps {
        // The binaries stay in target/ (the upload spec points there), so archive them alongside _release/.
        archiveArtifacts artifacts: '_release/**, target/*.jar, target/*.zip, material-theme-sbom-cyclonedx.json'
      }
    }
    stage('Publish SBOM') {
      when { expression { !params.betaRelease } }
      steps {
        script {
          cveCheck.publishSbom(
            component: 'blueriq-material-theme',
            artifact : 'material-theme-sbom-cyclonedx.json',
            release  : true,
            version  : env.RELEASE_VERSION,
            latest   : env.BRANCH_NAME == 'master'
          )
        }
      }
    }
    stage('Deploy') {
      when { expression { !params.betaRelease } }
      steps {
        withCredentials([sshUserPrivateKey(credentialsId: 'bq-gitlab-rw-material', keyFileVariable: 'GIT_SSH_KEY')]) {
          pwsh "./scripts/release.ps1 -Phase Push -Mode ${releaseMode} -Build ${BUILD_NUMBER} " +
            "-DevelopmentVersion ${params.developmentVersion} -Branch ${env.BRANCH_NAME}"
        }

        container('jfrog-cli') {
          withCredentials([usernamePassword(credentialsId: 'artifactory-rw-material',
                                            usernameVariable: 'ARTIFACTORY_USER', passwordVariable: 'ARTIFACTORY_PASSWORD')]) {
            sh 'jf rt upload --url=https://artifactory.blueriq.com/artifactory ' +
              '--user=$ARTIFACTORY_USER --password=$ARTIFACTORY_PASSWORD ' +
              '--spec=_release/upload-spec.json --threads=4 --fail-no-op'
          }
        }
      }
    }
    stage('Publish documentation') {
      when { expression { !params.betaRelease } }
      steps {
        withCredentials([usernamePassword(credentialsId: 'bq-docs-publish-credentials', usernameVariable: 'DOCS_USER', passwordVariable: 'DOCS_PASSWORD'),
                         string(credentialsId: 'bq-docs-publish-host', variable: 'DOCS_HOST')]) {
          // The docs go to bq-docs as ApiDocs/material/<version>, and replace ApiDocs/material/latest. The image has no
          // sshpass, so ssh takes the password from an askpass script that prints it from the environment.
          sh '''
            askpass="$WORKSPACE_TMP/docs-askpass.sh"
            mkdir -p "$WORKSPACE_TMP"
            printf '#!/bin/sh\\nprintf "%%s\\\\n" "$DOCS_PASSWORD"\\n' > "$askpass"
            chmod 700 "$askpass"
            export SSH_ASKPASS="$askpass" SSH_ASKPASS_REQUIRE=force

            base=/data/nginx/wwwroot/ApiDocs/material
            folder="$base/$RELEASE_VERSION"
            tar -czf - -C dist/docs . |
              ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o PubkeyAuthentication=no \\
                "$DOCS_USER@$DOCS_HOST" \\
                "mkdir -p '$folder' && tar -xzf - -C '$folder' && rm -rf '$base/latest' && cp -r '$folder' '$base/latest'"
          '''
        }
      }
    }
  }
}
