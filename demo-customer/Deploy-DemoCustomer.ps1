[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
# Intentionally no environment/host/target arguments: this package can only publish Dev.
# The existing deployment runner has access to this public web root, not IIS administration.
# Keep the root literal instead of requesting broader IIS configuration permissions.
$siteRoot='C:\inetpub\detent\engage-dev'
if(!(Test-Path -LiteralPath $siteRoot -PathType Container) -or !(Test-Path -LiteralPath "$siteRoot\index.html")){throw 'Expected the existing Engage Dev web root.'}
$target=Join-Path $siteRoot 'demo-customer'
if([IO.Path]::GetFullPath($target) -ne 'C:\inetpub\detent\engage-dev\demo-customer'){throw 'Invalid demo target.'}
foreach($folder in @($siteRoot,$target)){if((Test-Path -LiteralPath $folder) -and ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Deployment target must not be a link.'}}
$source=Join-Path $PSScriptRoot 'dist'
$expected=@('index.html','site.css','site.js','embed.js','garden-room.svg','mark.svg','web.config','demo-version.json')
$files=@(Get-ChildItem -LiteralPath $source -Force)
if($files.Count -ne $expected.Count -or @($files | Where-Object {$_.PSIsContainer -or $_.Name -notin $expected -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)}).Count){throw 'Unexpected public package contents.'}
$marker=Get-Content -LiteralPath "$source\demo-version.json" -Raw | ConvertFrom-Json
if($marker.environment -ne 'Dev' -or $marker.site -ne 'cedar-fern-demo'){throw 'Invalid Dev demo package.'}
[xml]$config=Get-Content -LiteralPath "$source\web.config" -Raw
if($config.configuration.'system.webServer'.rewrite){throw 'Demo must not change API routing.'}
if(Test-Path -LiteralPath $target){
 if(!(Test-Path -LiteralPath "$target\demo-version.json")){throw 'An unrelated website folder already exists; refusing to overwrite it.'}
 $backup='C:\DetentDeploy\backups\engage-demo-customer\'+(Get-Date -Format 'yyyyMMdd-HHmmss-ffff')
 New-Item -ItemType Directory -Path $backup -Force | Out-Null
 Copy-Item -LiteralPath $target -Destination $backup -Recurse
}
New-Item -ItemType Directory -Path $target -Force | Out-Null
foreach($name in $expected | Where-Object {$_ -ne 'index.html'}){Copy-Item -LiteralPath (Join-Path $source $name) -Destination (Join-Path $target $name) -Force}
Copy-Item -LiteralPath "$source\index.html" -Destination "$target\index.html" -Force
$node='C:\DetentRuntime\node-v24.22.2-win-x64\node.exe'
& $node (Join-Path $PSScriptRoot 'check-iis.mjs')
if($LASTEXITCODE -ne 0){throw 'Local HTTPS demo website verification failed.'}
Write-Host 'Published Dev-only demo: https://engage-dev.mialab.co.uk/demo-customer/'
