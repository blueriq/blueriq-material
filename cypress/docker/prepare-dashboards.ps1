param(
  [string] $RuntimeBranch = 'master',
  [string] $RuntimeUrl = 'git@bq-gitlab.everest.nl:blueriq/blueriq.git',
  [switch] $SkipCompose,
  [switch] $KeepPreparations
)

. "$PSScriptRoot/prepare-common.ps1"

$env:RUNTIME_IMAGE_BRANCH = $RuntimeBranch.ToLower()

if (-not $KeepPreparations) { Reset-Preparations }
$runtime = Get-RuntimeProperties $RuntimeUrl $RuntimeBranch
Copy-MavenArtifact 'blueriq-dcm-lists-standalone' $runtime.'com.blueriq.dcm.lists.api.version'
Copy-MavenArtifact 'blueriq-dcm-dashboard-service-standalone' $runtime.'com.blueriq.dcm.dashboard.version'
Copy-MavenArtifact 'blueriq-gateway-service' $runtime.'com.blueriq.gateway.version'
Copy-Frontend

if ($SkipCompose) { exit 0 }

Start-ComposeStack @('--file', 'cypress/docker/dashboards/docker-compose.yml', '--file', 'cypress/docker/dashboards/docker-compose.ports.yml')
