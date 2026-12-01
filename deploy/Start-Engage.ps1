param([string]$AppRoot = (Split-Path $PSScriptRoot -Parent), [string]$NodePath = 'C:\Program Files\nodejs\node.exe')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $AppRoot
if (!(Test-Path -LiteralPath $NodePath)) { throw 'Install Node.js 24 LTS or supply -NodePath.' }
if (!(Test-Path -LiteralPath (Join-Path $AppRoot '.env'))) { throw 'Create the API .env configuration first.' }
& $NodePath --import tsx server/index.ts
exit $LASTEXITCODE
