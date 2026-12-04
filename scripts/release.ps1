param(
    [Parameter(Mandatory)]
    [ValidateSet('Prepare', 'Package', 'Push')]
    [string]
    $Phase,

    [Parameter(Mandatory)]
    [ValidateSet('release', 'beta')]
    [string]
    $Mode,

    [Parameter(Mandatory)]
    [int]
    $Build,

    [string]
    $ReleaseVersion,

    [string]
    $DevelopmentVersion,

    [string]
    $Branch
)

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $True

$Root = Split-Path -Path $PSScriptRoot -Parent
$ReleaseDir = Join-Path $Root '_release'

# Prepare determines the version; Package and Push read it back from here.
$VersionFile = Join-Path $ReleaseDir 'version'

# The Package phase lists every artifact to upload in this file, so the Deploy stage can publish all of them in one
# `jf rt upload --spec`.
$UploadSpecFile = Join-Path $ReleaseDir 'upload-spec.json'

# Release repository, should be kept in sync with the POM's <distributionManagement>. The POM's distribution management
# block isn't used because jfrog-cli is used to deploy.
$ReleaseRepository = 'libs-blueriq-material-release-local'
$ReleaseGroup = 'com.blueriq'
$ArtifactId = 'blueriq-material-theme'

# The Angular builds the Build stage leaves behind: Maven copies dist into the jar and zips it, and zips standalone/dist
# as the -standalone zip.
$FrontendDists = @(
    (Join-Path $Root 'dist'),
    (Join-Path $Root 'standalone/dist')
)

function Assert-CleanWorkingTree
{
    & {
        $PSNativeCommandUseErrorActionPreference = $False
        git diff --exit-code HEAD
        if (!$?)
        {
            throw "A release requires a clean working directory"
        }
    }
}

function Set-PomVersion([string] $Version)
{
    mvn --batch-mode versions:set "-DnewVersion=$Version" -DgenerateBackupPoms=false
}

function Get-FullVersion
{
    if ([string]::IsNullOrEmpty($ReleaseVersion))
    {
        throw "ReleaseVersion must be set for the Prepare phase"
    }
    if ($ReleaseVersion -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$')
    {
        throw "Failed to parse '$ReleaseVersion' as a version number"
    }

    # A release keeps the plain 3-part version (release-scripts and the Runtime's com.blueriq.material-theme.version use
    # it); only a beta, which is never pushed or published, carries the build number to tell its archived artifacts
    # apart.
    $version = $ReleaseVersion
    if ($Mode -eq 'beta')
    {
        $version += "-beta.$Build"
    }

    return $version
}

function Get-ReleaseTag([string] $Version)
{
    # The tag name release-scripts' determineReleaseTag expects, and the escrow tooling reads.
    return "blueriq-material-theme-$Version"
}

function Get-PreparedVersion
{
    if (!(Test-Path -Path $VersionFile))
    {
        throw "$VersionFile is missing; the Prepare phase has to run before $Phase"
    }

    return (Get-Content -Path $VersionFile -Raw).Trim()
}

function Get-WorkspacePath([string] $Path)
{
    # jfrog-cli runs from the repository root, so spec patterns are relative to it and always forward slashed.
    return [IO.Path]::GetRelativePath($Root, $Path).Replace('\', '/')
}

function New-UploadSpec([string] $Version)
{
    # The single module's POM, the jar the Runtime takes, the zip the platform build unpacks and the -standalone zip.
    # No CycloneDX BOM: the SBOM is the pnpm one, published to Dependency-Track.
    $target = "$ReleaseRepository/$( $ReleaseGroup.Replace('.', '/') )/$ArtifactId/$Version/$ArtifactId-$Version"

    # Stage the POM at its release version: the Push phase rewrites the working-tree POM to the next development version
    # before `jf rt upload` runs, so upload the copy captured here instead of the live file.
    $stagedPom = Join-Path $ReleaseDir "$ArtifactId.pom"
    Copy-Item -Path (Join-Path $Root 'pom.xml') -Destination $stagedPom -Force

    $uploads = @(
        @{ pattern = Get-WorkspacePath $stagedPom; target = "$target.pom" }
        @{ pattern = "target/$ArtifactId-$Version.jar"; target = "$target.jar" }
        @{ pattern = "target/$ArtifactId-$Version.zip"; target = "$target.zip" }
        @{ pattern = "target/$ArtifactId-$Version-standalone.zip"; target = "$target-standalone.zip" }
    )

    # Verify all included files actually exist.
    foreach ($upload in $uploads)
    {
        if (!(Test-Path -Path (Join-Path $Root $upload.pattern)))
        {
            throw "$( $upload.pattern ) is missing; it cannot be published"
        }
    }

    $spec = @{ files = $uploads } | ConvertTo-Json -Depth 5
    Set-Content -Path $UploadSpecFile -Value $spec

    Write-Host "Wrote $UploadSpecFile"
    Write-Host $spec
}

function Invoke-Prepare
{
    Assert-CleanWorkingTree

    $fullVersion = Get-FullVersion
    Set-PomVersion -Version $fullVersion

    if ($Mode -eq 'release')
    {
        # Commit and tag locally, delaying push until the Deploy phase (after having succeeded building)
        $tag = Get-ReleaseTag -Version $fullVersion
        git commit -am "[release-script] release $tag"
        git tag --annotate --message "Release $fullVersion" $tag
    }

    New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
    Set-Content -NoNewline -Path $VersionFile -Value $fullVersion
}

function Invoke-Package
{
    $fullVersion = Get-PreparedVersion

    # The Angular builds are already done (the pipeline's Build stage). The resources copy and the assemblies do not
    # fail on a missing directory, so check the dists first rather than publish a theme without its build.
    foreach ($dist in $FrontendDists)
    {
        if (!(Test-Path -Path $dist -PathType Container) -or !(Get-ChildItem -Path $dist -Recurse -File | Select-Object -First 1))
        {
            throw "$dist is missing or empty; the frontend has to be built before the Package phase"
        }
    }

    mvn --batch-mode clean package

    New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
    New-UploadSpec -Version $fullVersion
}

function Invoke-Push
{
    if ($Mode -ne 'release')
    {
        throw "Only a release pushes git refs, not a $Mode"
    }
    if ([string]::IsNullOrEmpty($DevelopmentVersion))
    {
        throw "DevelopmentVersion must be set for the Push phase"
    }
    if ([string]::IsNullOrEmpty($Branch))
    {
        throw "Branch must be set for the Push phase"
    }
    $keyFile = $env:GIT_SSH_KEY
    if ([string]::IsNullOrEmpty($keyFile))
    {
        throw "GIT_SSH_KEY must be set for the Push phase"
    }

    $fullVersion = Get-PreparedVersion

    Set-PomVersion -Version $DevelopmentVersion
    git commit -am "[release-script] next development version $DevelopmentVersion"

    $env:GIT_SSH_COMMAND = "ssh -i ""$keyFile"" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null"

    # Atomic, and before the Deploy stage's upload: an already released version is refused here on its existing tag,
    # so nothing gets published for it.
    git push --atomic origin "HEAD:refs/heads/$Branch" "refs/tags/$( Get-ReleaseTag -Version $fullVersion )"
}

Push-Location -Path $Root
try
{
    switch ($Phase)
    {
        'Prepare' { Invoke-Prepare }
        'Package' { Invoke-Package }
        'Push' { Invoke-Push }
    }
}
finally
{
    Pop-Location
}
