param(
  [string] $RuntimeBranch = 'master',
  [string] $RuntimeUrl = 'git@bq-gitlab.everest.nl:blueriq/blueriq.git',
  [switch] $SkipCompose
)

. "$PSScriptRoot/prepare-common.ps1"

$env:RUNTIME_IMAGE_BRANCH = $RuntimeBranch.ToLower()

Reset-Preparations
$runtime = Get-RuntimeProperties $RuntimeUrl $RuntimeBranch
Copy-MavenArtifact 'blueriq-customerdata-sql-store-standalone-rest' $runtime.'com.blueriq.customerdata.api.version'
Copy-Frontend

if ($SkipCompose) { exit 0 }

Start-ComposeStack @('--file', 'cypress/docker/docker-compose.yml', '--file', 'cypress/docker/docker-compose.ports.yml')
