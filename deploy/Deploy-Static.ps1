param(
  [Parameter(Mandatory)][ValidateSet('engage','recover')][string]$Application,
  [ValidateSet('Live','Dev')][string]$Environment = 'Live',
  [switch]$SkipHealthCheck
)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'wwwroot'
$deploymentName = if ($Environment -eq 'Dev') { "$Application-dev" } else { $Application }
$target = "C:\inetpub\detent\$deploymentName"
$expected = [IO.Path]::GetFullPath($target).TrimEnd('\')
if ($expected -ne $target -or !(Test-Path -LiteralPath $target -PathType Container)) { throw 'Expected existing IIS website folder.' }
if ((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Website folder must not be a link.' }
if (!(Test-Path -LiteralPath "$source\index.html") -or !(Test-Path -LiteralPath "$source\web.config")) { throw 'Static package is incomplete.' }
[xml]$config = Get-Content -LiteralPath "$source\web.config" -Raw
if ($config.configuration.'system.webServer'.rewrite.rules.rule.action.url -match 'https?://') { throw 'Static package must not contain a backend proxy.' }
$unsafe = Get-ChildItem -LiteralPath $source -Recurse -Force | Where-Object {
  ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $_.Name -match '^(\.env(?:\..*)?|node_modules|server|database|private|\.git)$'
}
if ($unsafe) { throw 'Package contains private/backend files or links.' }
$backendMarker = "C:\DetentDeploy\config\$deploymentName-api.enabled"
$apiPort = if ($Application -eq 'engage') { 3001 } else { 3002 }
if ($Environment -eq 'Dev') { $apiPort += 2 }
$backendEnabled = Test-Path -LiteralPath $backendMarker
if (!$backendEnabled -and (Test-Path -LiteralPath "$target\web.config")) {
  # A setup interrupted after enabling IIS may not have written its final marker yet.
  [xml]$existingConfig = Get-Content -LiteralPath "$target\web.config" -Raw
  $backendEnabled = @($existingConfig.configuration.'system.webServer'.rewrite.rules.rule | Where-Object {
    $_.action.type -eq 'Rewrite' -and $_.action.url -eq "http://127.0.0.1:$apiPort/{R:0}"
  }).Count -gt 0
}
if ($backendEnabled) {
  # This marker is created by the administrator's backend installer, outside IIS.
  # Continue publishing frontend files while retaining the configured local API.
  $apiRule = $config.configuration.'system.webServer'.rewrite.rules.rule | Where-Object name -eq 'API unavailable in static deployment'
  if (!$apiRule) { throw 'Expected static API rule was not found.' }
  $apiRule.SetAttribute('name', "$Application API")
  $action = $apiRule.action
  $action.RemoveAll()
  $action.SetAttribute('type', 'Rewrite')
  $action.SetAttribute('url', "http://127.0.0.1:$apiPort/{R:0}")
  $action.SetAttribute('appendQueryString', 'true')
  if (!($config.configuration.'system.webServer'.rewrite.rules.rule | Where-Object name -eq 'HTTPS')) {
    $redirect = $config.CreateElement('rule')
    $redirect.SetAttribute('name','HTTPS'); $redirect.SetAttribute('stopProcessing','true')
    $redirect.InnerXml = '<match url="(.*)" /><conditions><add input="{HTTPS}" pattern="off" /></conditions><action type="Redirect" url="https://' + $deploymentName + '.mialab.co.uk/{R:1}" redirectType="Permanent" />'
    [void]$config.configuration.'system.webServer'.rewrite.rules.PrependChild($redirect)
  }
  $config.Save("$source\web.config")
}
# Assign the human-readable version only when Engage is actually published.
# Staging/builds do not consume a number; retrying the same commit keeps its version.
if ($Application -eq 'engage') {
  $versionTool = Join-Path $PSScriptRoot 'release-version.mjs'
  if (!(Test-Path -LiteralPath $versionTool)) { throw 'Release version helper is missing.' }
  $versionNode = 'C:\DetentRuntime\node-v24.22.2-win-x64\node.exe'
  & $versionNode $versionTool (Join-Path $source 'deployment.json') (Join-Path $target 'deployment.json')
  if ($LASTEXITCODE -ne 0) { throw 'Release version could not be assigned. The website has not been changed.' }
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-ffff'
$backup = "C:\DetentDeploy\backups\$deploymentName\$stamp"
New-Item -ItemType Directory -Path $backup -Force | Out-Null
# No purge: preserve existing files and old hashed assets for open browser sessions.
& robocopy.exe $target $backup /E /XJ /R:2 /W:2 /NFL /NDL /NJH /NJS
if ($LASTEXITCODE -ge 8) { throw "Backup failed: robocopy $LASTEXITCODE" }
& robocopy.exe $source $target /E /XJ /R:2 /W:2 /XF index.html /NFL /NDL /NJH /NJS
if ($LASTEXITCODE -ge 8) { throw "Copy failed: robocopy $LASTEXITCODE. Previous release is in $backup" }
Copy-Item -LiteralPath "$source\index.html" -Destination "$target\index.html" -Force
if (!$SkipHealthCheck) {
  $hostName = "$deploymentName.mialab.co.uk"
  $wanted = Get-Content -LiteralPath "$source\deployment.json" -Raw | ConvertFrom-Json
  if ($backendEnabled) {
    $node = 'C:\DetentRuntime\node-v24.22.2-win-x64\node.exe'
    $checkArgs = @((Join-Path $PSScriptRoot 'check-local-iis.mjs'),$Application,$wanted.commit)
    if ($Environment -eq 'Dev') { $checkArgs += '--dev' }
    & $node @checkArgs
    if ($LASTEXITCODE -ne 0) { throw "Local HTTPS checks failed. Backup: $backup" }
    Write-Host "Published $Application. Previous files: $backup"
    exit 0
  }
  $marker = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1/deployment.json' -Headers @{ Host=$hostName; 'Cache-Control'='no-cache' } -TimeoutSec 30
  if (($marker.Content | ConvertFrom-Json).commit -ne $wanted.commit) { throw "IIS is not serving the expected release. Backup: $backup" }
  foreach ($route in @('/', '/deployment-route-check')) {
    $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1$route" -Headers @{ Host=$hostName; 'Cache-Control'='no-cache' } -TimeoutSec 30
    if ($response.StatusCode -ne 200 -or $response.Content -notmatch '<html') { throw "IIS route check failed: $route. Backup: $backup" }
  }
  if ($backendEnabled) {
    $healthRoute = if ($Application -eq 'engage') { '/api/health/ready' } else { '/api/health' }
    $health = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1$healthRoute" -Headers @{ Host=$hostName } -TimeoutSec 30
    if ($health.StatusCode -ne 200) { throw 'Configured API is not ready.' }
  }
}
Write-Host "Published $Application. Previous files: $backup"
exit 0
