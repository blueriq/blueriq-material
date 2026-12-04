#!groovy
@Library('cve-checks') _

boolean isMaster = env.BRANCH_NAME == 'master'

pipeline {
  agent {
    kubernetes {
      yamlFile 'build.yaml'
      defaultContainer 'nodejs-build'
    }
  }

  environment {
    // The nodejs-build image's corepack pnpm wrapper self-authenticates to Artifactory from these.
    NPM_READONLY = credentials('npm-readonly')
    NPM_USERNAME = "${env.NPM_READONLY_USR}"
    NPM_PASSWORD = "${env.NPM_READONLY_PSW}"
  }

  options {
    timeout(time: 30, unit: 'MINUTES')
    buildDiscarder logRotator(numToKeepStr: '5')
    disableConcurrentBuilds()
    ansiColor('xterm')
    gitLabConnection gitLabConnection: 'Blueriq-Gitlab'
    gitlabBuilds(builds: [
      'Branch build',
    ])
  }

  stages {
    stage('Prepare') {
      steps {
        updateGitlabCommitStatus name: 'Branch build', state: 'running'
        discoverReferenceBuild referenceJob: 'blueriq-material-build/master'
      }
    }

    stage('Install') {
      steps {
        sh 'pnpm install --frozen-lockfile --ignore-scripts'
        sh 'pnpm run ng:version'
      }
    }

    stage('Verify & build') {
      parallel {
        stage('Test') {
          steps {
            catchError(buildResult: 'UNSTABLE', stageResult: 'UNSTABLE') {
              sh 'pnpm run verify'
            }
          }
        }
        stage('ESLint') {
          steps {
            catchError(buildResult: 'UNSTABLE', stageResult: 'UNSTABLE') {
              sh 'pnpm run eslint --format checkstyle --output-file eslint_results_checkstyle.xml'
            }
          }
        }
        stage('Stylelint') {
          steps {
            // Quoted, so stylelint expands the glob itself: the shell would only match one directory level.
            catchError(buildResult: 'UNSTABLE', stageResult: 'UNSTABLE') {
              sh 'pnpm exec stylelint --custom-formatter node_modules/stylelint-checkstyle-reporter/index.js ' +
                '"src/**/*.scss" -o stylelint_results_checkstyle.xml'
            }
          }
        }
        stage('Build') {
          steps {
            sh 'pnpm run build --progress=false'
          }
        }
      }
    }

    stage('Publish SBOM') {
      steps {
        sh 'pnpm sbom --sbom-format cyclonedx --sbom-spec-version 1.6 --sbom-type application --prod --no-optional ' +
          '--fail-if-no-match --filter-prod "blueriq-material..." --out material-theme-sbom-cyclonedx.json'
        script {
          cveCheck.publishSbom(
            component: 'blueriq-material-theme',
            artifact : 'material-theme-sbom-cyclonedx.json',
            release  : false,
            latest   : isMaster
          )
        }
      }
    }
  }

  post {
    always {
      archiveArtifacts artifacts: 'testresults/*.xml', allowEmptyArchive: true
      junit testResults: 'testresults/*.xml', allowEmptyResults: true
      recordIssues skipBlames: true,
        enabledForFailure: true,
        name: 'Linting warnings',
        tool: esLint(pattern: '*_results_checkstyle.xml'),
        sourceCodeEncoding: 'UTF-8',
        qualityGates: [
          [threshold: 1, type: 'TOTAL', unstable: false],
          [threshold: 1, type: 'TOTAL_HIGH', unstable: true],
          [threshold: 1, type: 'TOTAL_NORMAL', unstable: true],
          [threshold: 1, type: 'TOTAL_LOW', unstable: true]
        ]
      recordCoverage(
        tools: [[parser: 'COBERTURA', pattern: 'coverage/frontend/cobertura-coverage.xml']],
        failOnError: true,
        qualityGates: [
          [criticality: 'FAILURE', integerThreshold: 80, metric: 'LINE', threshold: 80.0],
          [criticality: 'FAILURE', integerThreshold: 80, metric: 'PACKAGE', threshold: 80.0],
          [criticality: 'FAILURE', integerThreshold: 80, metric: 'CLASS', threshold: 80.0],
          [criticality: 'FAILURE', integerThreshold: 80, metric: 'METHOD', threshold: 80.0],
          [criticality: 'FAILURE', integerThreshold: 80, metric: 'FILE', threshold: 80.0],
          [criticality: 'FAILURE', integerThreshold: 80, metric: 'BRANCH', threshold: 80.0],
        ]
      )
      notifyBuildStatus()
    }
    success {
      script {
        if (isMaster) {
          try {
            pushToGithub()
          } catch (error) {
            updateGitlabCommitStatus name: 'Branch build', state: 'failed'
            throw error
          }
        }
        updateGitlabCommitStatus name: 'Branch build', state: 'success'
      }
    }

    unsuccessful {
      updateGitlabCommitStatus name: 'Branch build', state: 'failed'
    }
  }

}


def notifyBuildStatus() {
  // notify the person who started the build and the persons who's commits broke the build
  step([$class                  : 'Mailer',
        notifyEveryUnstableBuild: true,
        sendToIndividuals       : false,
        recipients              : emailextrecipients([culprits(), requestor()]) + " ${DEVELOPERS_EMAIL}"
  ])
}

def pushToGithub() {
  withCredentials([sshUserPrivateKey(credentialsId: 'bq-ci-pipeline git.blueriq.com key', keyFileVariable: 'GITLAB_KEY'),
                   usernamePassword(credentialsId: 'blueriq-material_github.com', usernameVariable: 'GIT_USERNAME', passwordVariable: 'GIT_PASSWORD')]) {
    // The checkout fetched no tags, so get them from GitLab with the checkout's own key. GitHub gets the token from an
    // askpass script, so it is neither on the command line nor in .git/config.
    sh '''
      GIT_SSH_COMMAND="ssh -i $GITLAB_KEY -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null" git fetch --tags origin

      askpass="$WORKSPACE_TMP/github-askpass.sh"
      mkdir -p "$WORKSPACE_TMP"
      printf '#!/bin/sh\\ncase "$1" in Username*) printf "%%s\\\\n" "$GIT_USERNAME" ;; *) printf "%%s\\\\n" "$GIT_PASSWORD" ;; esac\\n' > "$askpass"
      chmod 700 "$askpass"
      export GIT_ASKPASS="$askpass"

      git push --atomic --tags https://github.com/blueriq/blueriq-material.git HEAD:refs/heads/master
    '''
  }
}
