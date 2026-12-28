param(
  [ValidateSet('desktop', 'tv', 'both')]
  [string]$Variant = 'both',
  [int]$MaxAgeMinutes = 0,
  [switch]$SkipInstaller,
  [switch]$RequireSignature
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$releaseRoot = Join-Path $root 'release'
$signaturesRequired = $RequireSignature -or $env:REELHOUSE_REQUIRE_SIGNATURE -eq '1'
$failures = New-Object 'System.Collections.Generic.List[string]'

function Add-Failure([string]$Message) {
  $script:failures.Add($Message)
  [Console]::Error.WriteLine("FAIL: $Message")
}

function Test-OnlyEntries([string]$Path, [string[]]$Allowed, [string]$Label) {
  if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
    Add-Failure "$Label is missing: $Path"
    return
  }
  foreach ($entry in (Get-ChildItem -LiteralPath $Path -Force)) {
    if ($entry.Name -notin $Allowed) { Add-Failure "Unexpected $Label entry: $($entry.FullName)" }
  }
}

function Test-Authenticode([string]$Path) {
  try {
    $signature = Get-AuthenticodeSignature -FilePath $Path
    $status = [string]$signature.Status
    if ($script:signaturesRequired) {
      if ($status -ne 'Valid' -or -not $signature.SignerCertificate) {
        Add-Failure "Authenticode signature is not valid: $Path (status: $status)"
      }
      if (-not $signature.TimeStamperCertificate) {
        Add-Failure "Authenticode timestamp is missing: $Path"
      }
    }
    Write-Output "signature: $status | $Path"
  } catch {
    if ($script:signaturesRequired) { Add-Failure "Could not read Authenticode signature: $Path ($($_.Exception.Message))" }
    else { Write-Output "signature: unavailable | $Path" }
  }
}

function Get-LatestWrite([System.IO.FileInfo[]]$Files) {
  $latest = [DateTime]::MinValue
  foreach ($file in $Files) {
    if ($file -and $file.LastWriteTimeUtc -gt $latest) { $latest = $file.LastWriteTimeUtc }
  }
  return $latest
}

function Test-Freshness([string]$Path, [DateTime]$SourceTime, [string]$Label) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return }
  $artifactTime = (Get-Item -LiteralPath $Path).LastWriteTimeUtc
  if ($SourceTime -ne [DateTime]::MinValue -and $artifactTime -lt $SourceTime.AddSeconds(-2)) {
    Add-Failure "$Label is older than its source inputs: $Path"
  }
  if ($MaxAgeMinutes -gt 0 -and $artifactTime -lt (Get-Date).ToUniversalTime().AddMinutes(-$MaxAgeMinutes)) {
    Add-Failure "$Label is older than $MaxAgeMinutes minutes: $Path"
  }
}

$variantsToCheck = if ($Variant -eq 'both') { @('desktop', 'tv') } else { @($Variant) }
foreach ($variantName in $variantsToCheck) {
  $appName = if ($variantName -eq 'tv') { 'Reelhouse TV' } else { 'Reelhouse' }
  $main = if ($variantName -eq 'tv') { 'tv-main.cjs' } else { 'main.cjs' }
  $builder = if ($variantName -eq 'tv') { 'build-exe-tv.mjs' } else { 'build-exe.mjs' }
  $appDir = Join-Path $releaseRoot "$appName-win32-x64"
  $appExe = Join-Path $appDir "$appName.exe"
  $payload = Join-Path $appDir 'resources\app'
  $standalone = Join-Path $payload '.next-standalone\standalone'
  $setupPath = Join-Path $releaseRoot "$appName Setup.exe"

  Write-Output "=== $appName ==="
  if (-not (Test-Path -LiteralPath $appExe -PathType Leaf)) {
    Add-Failure "Packaged executable is missing: $appExe"
    continue
  }

  $requiredFiles = @(
    (Join-Path $payload 'package.json'),
    (Join-Path $payload "electron\$main"),
    (Join-Path $payload 'electron\preload.cjs'),
    (Join-Path $payload 'electron\splash.html'),
    (Join-Path $standalone 'server.js'),
    (Join-Path $standalone 'package.json'),
    (Join-Path $standalone 'node_modules\next\package.json'),
    (Join-Path $standalone '.next-standalone\BUILD_ID')
  )
  foreach ($path in $requiredFiles) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { Add-Failure "Required payload file is missing: $path" }
  }
  $requiredDirectories = @((Join-Path $standalone '.next-standalone\static'))
  if (Test-Path -LiteralPath (Join-Path $root 'public') -PathType Container) {
    $requiredDirectories += Join-Path $standalone 'public'
  }
  foreach ($path in $requiredDirectories) {
    if (-not (Test-Path -LiteralPath $path -PathType Container)) { Add-Failure "Required payload directory is missing: $path" }
  }

  Test-OnlyEntries $payload @('package.json', 'electron', '.next-standalone') 'packaged app'
  Test-OnlyEntries (Join-Path $payload '.next-standalone') @('standalone') 'Next.js runtime root'
  Test-OnlyEntries $standalone @('server.js', 'package.json', 'node_modules', '.next-standalone', 'public') 'standalone runtime'

  if (Test-Path -LiteralPath $payload -PathType Container) {
    foreach ($entry in (Get-ChildItem -LiteralPath $payload -Recurse -Force)) {
      if ($entry.PSIsContainer) {
        if ($entry.Name -in @('cache', '.cache', '.next')) {
          Add-Failure "Cache/build directory found in packaged payload: $($entry.FullName)"
        }
        continue
      }
      $name = $entry.Name.ToLowerInvariant()
      $isEnvironment = $name.StartsWith('.env')
      $isSecret = $entry.Extension.ToLowerInvariant() -in @('.pfx', '.p12', '.key') -or
        $name -in @('credentials.json', 'secrets.json', 'id_rsa', 'id_ed25519') -or
        $name.StartsWith('id_rsa.') -or $name.StartsWith('id_ed25519.')
      if ($isEnvironment -or $isSecret) { Add-Failure "Environment/secret file found in packaged payload: $($entry.FullName)" }
      if ($name.EndsWith('.tsbuildinfo') -or $name.EndsWith('.pack')) {
        Add-Failure "Build intermediate found in packaged payload: $($entry.FullName)"
      }
    }
  }

  try {
    $manifest = Get-Content -LiteralPath (Join-Path $payload 'package.json') -Raw | ConvertFrom-Json
    if ([string]::IsNullOrWhiteSpace([string]$manifest.version)) { Add-Failure "Packaged app version is missing: $appName" }
    if ($env:REELHOUSE_BUILD_VERSION -and $manifest.version -ne $env:REELHOUSE_BUILD_VERSION) {
      Add-Failure "Packaged version $($manifest.version) does not match REELHOUSE_BUILD_VERSION=$env:REELHOUSE_BUILD_VERSION"
    }
    Write-Output "version: $($manifest.version)"
  } catch {
    Add-Failure "Could not read packaged app manifest for $appName ($($_.Exception.Message))"
  }

  $appSourceFiles = @(
    (Get-Item -LiteralPath (Join-Path $root 'package.json')),
    (Get-Item -LiteralPath (Join-Path $root 'package-lock.json')),
    (Get-Item -LiteralPath (Join-Path $root 'next.config.mjs')),
    (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'build-standalone.mjs')),
    (Get-Item -LiteralPath (Join-Path $PSScriptRoot $builder)),
    (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'release-runtime.mjs')),
    (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'sign-windows.mjs'))
  )
  foreach ($directory in @('app', 'components', 'lib', 'electron', 'public')) {
    $path = Join-Path $root $directory
    if (Test-Path -LiteralPath $path -PathType Container) {
      $appSourceFiles += Get-ChildItem -LiteralPath $path -Recurse -Force -File
    }
  }
  $latestAppSource = Get-LatestWrite $appSourceFiles
  Test-Freshness $appExe $latestAppSource 'Packaged executable'
  Test-Freshness (Join-Path $standalone 'server.js') $latestAppSource 'Packaged standalone server'

  foreach ($executable in (Get-ChildItem -LiteralPath $appDir -Recurse -Force -File -Filter '*.exe')) {
    Test-Authenticode $executable.FullName
  }

  if (-not $SkipInstaller) {
    if (-not (Test-Path -LiteralPath $setupPath -PathType Leaf)) {
      Add-Failure "Installer is missing: $setupPath"
    } else {
      $installerSourceFiles = $appSourceFiles + (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'make-installer.mjs'))
      Test-Freshness $setupPath (Get-LatestWrite $installerSourceFiles) 'Installer'
      $appExeTime = (Get-Item -LiteralPath $appExe).LastWriteTimeUtc
      if ((Get-Item -LiteralPath $setupPath).LastWriteTimeUtc -lt $appExeTime.AddSeconds(-2)) {
        Add-Failure "Installer predates the packaged executable: $setupPath"
      }
      Test-Authenticode $setupPath
    }
  }
}

if ($failures.Count -gt 0) {
  [Console]::Error.WriteLine("Release verification failed with $($failures.Count) error(s).")
  exit 1
}

Write-Output 'Release verification passed.'
exit 0
