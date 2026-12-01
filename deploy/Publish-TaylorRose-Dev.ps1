param([Parameter(Mandatory)][string]$PackageRoot)
$ErrorActionPreference = 'Stop'
$package = [IO.Path]::GetFullPath($PackageRoot).TrimEnd('\')
if (!$package.StartsWith('C:\DetentDeploy\runners\engage\voice-staging\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Use the staged Dev package.' }
$site = 'C:\inetpub\detent\engage-dev'
$target = Join-Path $site 'demo-taylor-rose'
$source = Join-Path $package 'static\wwwroot\demo-taylor-rose'
if (!(Test-Path -LiteralPath $site -PathType Container)) { throw 'Existing Engage Dev website required.' }
foreach ($folder in @($site,$source)) { if ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked folders are not allowed.' } }
if ((Test-Path -LiteralPath $target) -and ((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Demo target must not be a link.' }
$files = @('index.html','site.css','site.js','services.json','logo.svg','hero.jpg')
foreach ($name in $files) { $item=Get-Item -LiteralPath (Join-Path $source $name); if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected demo asset.' } }
$html = Get-Content -LiteralPath (Join-Path $source 'index.html') -Raw
if (!$html.Contains('DETENT ENGAGE DEMONSTRATION') -or !$html.Contains('kb_97ef6b0242b499b61c44133e0c11a71b') -or !$html.Contains('https://engage-dev.mialab.co.uk/widget')) { throw 'Expected labelled Dev demo and tenant embed.' }
$backup = 'C:\DetentDeploy\backups\engage-dev-demo-taylor-rose\' + (Get-Date -Format 'yyyyMMdd-HHmmss-ffff')
$existed=Test-Path -LiteralPath $target
if ($existed) { New-Item -ItemType Directory -Path $backup -Force | Out-Null; foreach ($name in $files) { $old=Join-Path $target $name; if(Test-Path -LiteralPath $old){Copy-Item -LiteralPath $old -Destination (Join-Path $backup $name)} } }
New-Item -ItemType Directory -Path $target -Force | Out-Null
try {
 foreach ($name in $files) { Copy-Item -LiteralPath (Join-Path $source $name) -Destination (Join-Path $target $name) -Force }
 & 'C:\DetentRuntime\node-v24.22.2-win-x64\node.exe' (Join-Path $package 'scripts\check-taylor-demo.mjs')
 if ($LASTEXITCODE -ne 0) { throw 'Dev demo verification failed.' }
 Write-Host 'Taylor Rose demonstration published to Engage Dev. App, API, credentials and Live were not changed.'
} catch {
 if ($existed) { foreach ($name in $files) { $old=Join-Path $backup $name;if(Test-Path -LiteralPath $old){Copy-Item -LiteralPath $old -Destination (Join-Path $target $name) -Force} } }
 throw
}
