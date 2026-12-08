# Run as Administrator after installing IIS, URL Rewrite 2.1 and ARR 3.
param([Parameter(Mandatory)][string]$SiteName,[Parameter(Mandatory)][string]$HostName,[Parameter(Mandatory)][string]$CertificateThumbprint,[Parameter(Mandatory)][string]$WebRoot)
$ErrorActionPreference='Stop'
Import-Module WebAdministration
$resolved = (Resolve-Path -LiteralPath $WebRoot).Path
if (!(Test-Path -LiteralPath (Join-Path $resolved 'index.html')) -or !(Test-Path -LiteralPath (Join-Path $resolved 'web.config'))) { throw 'WebRoot must be the built dist directory.' }
if (Test-Path "IIS:\Sites\$SiteName") { throw 'The site exists. Update its files through your normal deployment procedure.' }
if (!(Test-Path "Cert:\LocalMachine\My\$CertificateThumbprint")) { throw 'Certificate was not found in LocalMachine/My.' }
Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'enabled' -Value 'True'
Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'timeout' -Value '00:03:00'
# RC2.1: no ARR response buffering, so a pushed chat reply's lines reach the visitor as they are written (docs/RESPONSIVENESS.md).
Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'responseBufferLimit' -Value 0
New-WebAppPool -Name $SiteName
Set-ItemProperty "IIS:\AppPools\$SiteName" -Name managedRuntimeVersion -Value ''
New-Website -Name $SiteName -PhysicalPath $resolved -ApplicationPool $SiteName -Port 80 -HostHeader $HostName
New-WebBinding -Name $SiteName -Protocol https -Port 443 -HostHeader $HostName -SslFlags 1
(Get-WebBinding -Name $SiteName -Protocol https).AddSslCertificate($CertificateThumbprint,'My')
Write-Host 'IIS site created. Start the loopback API service and verify /api/health/ready.'
