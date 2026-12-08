[CmdletBinding()]
param(
  [ValidateSet('engage','recover','both')][string]$Application = 'both',
  [ValidateSet('Live','Dev')][string]$Environment = 'Live',
  [string]$SqlServer = '192.168.10.20',
  [int]$SqlPort = 1433,
  [string]$SqlSetupUser = 'sa',
  [string]$AdminEmail = 'tom.haslett@detentgtm.io',
  [switch]$TrustLabSqlCertificate
)
$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this script from Windows PowerShell as Administrator on the IIS server.' }
Import-Module WebAdministration
$apps = if ($Application -eq 'both') { @('engage','recover') } else { @($Application) }
$runtimeRoot = 'C:\DetentRuntime'
$downloads = Join-Path $runtimeRoot 'downloads'
New-Item -ItemType Directory -Path $downloads -Force | Out-Null
function Get-VerifiedFile([string]$Url,[string]$Destination,[string]$Sha256) {
  if (!(Test-Path -LiteralPath $Destination) -or (Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash -ne $Sha256) {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Destination
  }
  if ((Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash -ne $Sha256) { throw "Download checksum failed: $Destination" }
}
function Set-PrivateFolder([string]$Path,[string]$ServiceSid='', [string]$ServiceRights='ReadAndExecute') {
  New-Item -ItemType Directory -Path $Path -Force | Out-Null
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true,$false)
  foreach ($sid in @('S-1-5-18','S-1-5-32-544')) {
    $identity = New-Object Security.Principal.SecurityIdentifier($sid)
    $rule = New-Object Security.AccessControl.FileSystemAccessRule($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $acl.AddAccessRule($rule)
  }
  if ($ServiceSid) {
    $identity = New-Object Security.Principal.SecurityIdentifier($ServiceSid)
    $rule = New-Object Security.AccessControl.FileSystemAccessRule($identity,$ServiceRights,'ContainerInherit,ObjectInherit','None','Allow')
    $acl.AddAccessRule($rule)
  }
  Set-Acl -LiteralPath $Path -AclObject $acl
}
function Convert-SecretToText([Security.SecureString]$Secret) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secret)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}
function Read-AdministratorPassword([string]$DisplayName,[string]$Email) {
  while ($true) {
    $secret = Read-Host "Choose the $DisplayName password for $Email (16-128 characters; uppercase, lowercase, number and symbol)" -AsSecureString
    $valid = $false
    try {
      $text = Convert-SecretToText $secret
      # Match initialize-backend.mjs exactly; PowerShell's default -match is
      # case-insensitive and would incorrectly accept a missing letter case.
      $valid = $text.Length -ge 16 -and $text.Length -le 128 -and $text -cmatch '[A-Z]' -and $text -cmatch '[a-z]' -and $text -cmatch '[0-9]' -and $text -cmatch '[^a-zA-Z0-9]'
    } finally { $text = $null; if (!$valid) { $secret.Dispose() } }
    if ($valid) { return $secret }
    Write-Host 'Password requirements were not met. Enter a new password; setup will continue from here.'
  }
}
foreach ($app in $apps) {
  $displayName = if ($app -eq 'engage') { 'Engage' } else { 'Recover' }
  $deploymentName = if ($Environment -eq 'Dev') { "$app-dev" } else { $app }
  $stageSuffix = if ($Environment -eq 'Dev') { '\dev' } else { '' }
  $siteName = "Detent-$displayName-$Environment"
  $site = Get-Website -Name $siteName
  if (!$site -and $Environment -eq 'Live') { $siteName="Detent-$displayName"; $site=Get-Website -Name $siteName }
  if (!$site -or [IO.Path]::GetFullPath($site.physicalPath).TrimEnd('\') -ne "C:\inetpub\detent\$deploymentName") { throw "Check the existing $deploymentName IIS website path." }
  $https = Get-WebBinding -Name $siteName -Protocol https | Where-Object bindingInformation -like "*:$deploymentName.mialab.co.uk"
  if (!$https) { throw "Configure the HTTPS binding for $app.mialab.co.uk first." }
  $versionFile = "C:\DetentDeploy\runners\$app\backend-staging$stageSuffix\LATEST.txt"
  if (!(Test-Path -LiteralPath $versionFile)) { throw "Wait for the new $displayName GitHub Actions deployment to finish staging its backend." }
  $version = (Get-Content -LiteralPath $versionFile -Raw).Trim()
  if ($version -notmatch '^[a-f0-9]{40}$') { throw 'Invalid staged commit.' }
}

if (!(Get-WebGlobalModule | Where-Object Name -eq 'ApplicationRequestRouting')) {
  $arr = Join-Path $downloads 'requestRouter_amd64.msi'
  Get-VerifiedFile 'https://download.microsoft.com/download/E/9/8/E9849D6A-020E-47E4-9FD0-A023E99B54EB/requestRouter_amd64.msi' $arr 'FB61FDB7101795A34D5129CB37EEE43AB675C7ED76BA3A3B23B039D8C90C2A4B'
  $installer = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i',('"' + $arr + '"'),'/qn','/norestart') -Wait -PassThru -WindowStyle Hidden
  if ($installer.ExitCode -notin @(0,3010)) { throw "ARR installation failed with exit code $($installer.ExitCode)." }
  if ($installer.ExitCode -eq 3010) { throw 'ARR needs a server restart. Restart Windows, then run this installer again.' }
}
Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name enabled -Value $true
Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name timeout -Value '00:10:00'
$nodeVersion = '24.22.2'
$nodeZip = Join-Path $downloads "node-v$nodeVersion-win-x64.zip"
Get-VerifiedFile "https://nodejs.org/dist/v$nodeVersion/node-v$nodeVersion-win-x64.zip" $nodeZip 'ca1bff5d8ead13c9f2ea404a176db46bd430704d5b5113734049fa365e7799e2'
$nodeDir = Join-Path $runtimeRoot "node-v$nodeVersion-win-x64"
if (!(Test-Path -LiteralPath "$nodeDir\node.exe")) { Expand-Archive -LiteralPath $nodeZip -DestinationPath $runtimeRoot -Force }
$node = Join-Path $nodeDir 'node.exe'
$env:Path = "$nodeDir;$env:Path"
$pnpmRoot = Join-Path $runtimeRoot 'pnpm'
$pnpm = Join-Path $pnpmRoot 'node_modules\pnpm\bin\pnpm.cjs'
if (!(Test-Path -LiteralPath $pnpm)) {
  & $node "$nodeDir\node_modules\npm\bin\npm-cli.js" install --global --prefix $pnpmRoot pnpm@11.25.0
  if ($LASTEXITCODE -ne 0) { throw 'pnpm installation failed.' }
}
$wrapper = Join-Path $downloads 'WinSW-x64.exe'
Get-VerifiedFile 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe' $wrapper '05B82D46AD331CC16BDC00DE5C6332C1EF818DF8CEEFCD49C726553209B3A0DA'
$sqlSecret = Read-Host "SQL setup password for $SqlSetupUser on $SqlServer (not saved)" -AsSecureString
try {
  foreach ($app in $apps) {
    $displayName = if ($app -eq 'engage') { 'Engage' } else { 'Recover' }
    $deploymentName = if ($Environment -eq 'Dev') { "$app-dev" } else { $app }
    $stageSuffix = if ($Environment -eq 'Dev') { '\dev' } else { '' }
    $serviceName = if ($Environment -eq 'Dev') { "Detent$($displayName)DevAPI" } else { "Detent$($displayName)API" }
    $appRoot = "C:\Apps\Detent\$deploymentName"
    $dataRoot = "C:\DetentData\$deploymentName"
    $version = (Get-Content -LiteralPath "C:\DetentDeploy\runners\$app\backend-staging$stageSuffix\LATEST.txt" -Raw).Trim()
    $staged = "C:\DetentDeploy\runners\$app\backend-staging$stageSuffix\$version"
    if ($app -eq 'recover') {
      if (!(Test-Path -LiteralPath "$staged\backend\scripts\initialize-backend.mjs")) {
        Expand-Archive -LiteralPath "$staged\recover-iis.zip" -DestinationPath $staged -Force
      }
      $source = "$staged\backend"
    } else { $source = $staged }
    if (!(Test-Path -LiteralPath "$source\scripts\initialize-backend.mjs")) { throw 'Staged release is missing the setup helper. Wait for the latest GitHub workflow.' }
    if (Test-Path -LiteralPath "$source\.env") { throw 'The release must not contain production configuration.' }
    # RC2: every script and XML file names the API service DetentEngageAPI (Dev: DetentEngageDevAPI). An install made by
    # hand from the old deploy/EngageService.xml used the id DetentEngage: stop it and remove its registration so the
    # service below takes over the same folder, .env and data. Its files and logs are kept.
    $legacyName = "Detent$displayName"
    if ($Environment -eq 'Live' -and $legacyName -ne $serviceName) {
      $legacyService = Get-Service -Name $legacyName -ErrorAction SilentlyContinue
      if ($legacyService) {
        if ($legacyService.Status -ne 'Stopped') { Stop-Service -Name $legacyName; $legacyService.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30)) }
        & sc.exe delete $legacyName | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Could not remove the old service $legacyName. Remove it with sc.exe delete $legacyName, then run this script again." }
        Write-Host "Replaced the old service $legacyName with $serviceName."
      }
    }
    $existingService = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
    if ($existingService) { Stop-Service -Name $serviceName; $existingService.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30)) }
    # Spec v3.1 SCALE-02: Engage runs background jobs and schedules (server/worker.ts) as its own Windows service, so
    # uploads and analysis never compete with visitor replies in the API process. Stop it with the API.
    $workerName = if ($Environment -eq 'Dev') { "Detent$($displayName)DevWorker" } else { "Detent$($displayName)Worker" }
    $existingWorker = if ($app -eq 'engage') { Get-Service -Name $workerName -ErrorAction SilentlyContinue } else { $null }
    if ($existingWorker) { Stop-Service -Name $workerName; $existingWorker.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60)) }
    $apiPort = if ($app -eq 'engage') { 3001 } else { 3002 }
    if ($Environment -eq 'Dev') { $apiPort += 2 }
    if (Get-NetTCPConnection -State Listen -LocalPort $apiPort -ErrorAction SilentlyContinue) { throw "Port $apiPort is already in use." }
    # RC2 security checklist item 8: the API listens on 0.0.0.0, and this rule blocks its port from every other computer.
    # IIS on this server reaches it at 127.0.0.1, and Windows Firewall does not filter loopback traffic, so IIS is not
    # affected. A block rule wins over any allow rule (for example one Windows added for node.exe). Idempotent: the rule
    # is replaced each run, so the port always matches this environment's API port.
    $firewallRule = "Detent-$deploymentName-API-block-remote"
    Get-NetFirewallRule -Name $firewallRule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name $firewallRule -DisplayName "Detent $displayName $Environment API: block port $apiPort from other computers" -Direction Inbound -Protocol TCP -LocalPort $apiPort -RemoteAddress Any -Action Block -Profile Any | Out-Null
    Set-PrivateFolder $appRoot
    Set-PrivateFolder $dataRoot
    if (Test-Path -LiteralPath "$appRoot\.env") {
      $backup = Join-Path $dataRoot ('setup-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
      New-Item -ItemType Directory -Path $backup | Out-Null
      Copy-Item -LiteralPath "$appRoot\.env" -Destination "$backup\.env"
    }
    foreach ($name in @('server','database','scripts','package.json','pnpm-lock.yaml','pnpm-workspace.yaml')) {
      Copy-Item -LiteralPath (Join-Path $source $name) -Destination $appRoot -Recurse -Force
    }
    # The reviewed schema tool (scripts/prod-schema.ts) checks every migration against deploy/dev-schema-review.json.
    if ($app -eq 'engage') { Copy-Item -LiteralPath (Join-Path $source 'deploy') -Destination $appRoot -Recurse -Force }
    if ($app -eq 'recover') { Copy-Item -LiteralPath "$source\base44" -Destination $appRoot -Recurse -Force }
    Push-Location -LiteralPath $appRoot
    try {
      # Keep runtime package files independent of the administrator's pnpm
      # store, so their permissions belong to this application deployment.
      & $node $pnpm install --prod --frozen-lockfile --package-import-method=copy
      if ($LASTEXITCODE -ne 0) { throw "$displayName dependency installation failed." }
      $adminSecret = Read-AdministratorPassword $displayName $AdminEmail
      try {
        $env:DETENT_SETUP_APPLICATION = $app
        $env:DETENT_SETUP_ENVIRONMENT = $Environment
        $env:DETENT_SETUP_SQL_DATABASE = "Detent-$displayName-$Environment"
        $env:DETENT_SETUP_SQL_LOGIN = if ($Environment -eq 'Dev') { "detent_$($app)_dev_app" } else { "detent_$($app)_app" }
        $env:DETENT_SETUP_PUBLIC_ORIGIN = "https://$deploymentName.mialab.co.uk"
        $env:DETENT_SETUP_PORT = [string]$apiPort
        $env:DETENT_SETUP_DATA_ROOT = $dataRoot.Replace('\','/')
        $env:DETENT_SETUP_SQL_SERVER = $SqlServer
        $env:DETENT_SETUP_SQL_PORT = [string]$SqlPort
        $env:DETENT_SETUP_SQL_USER = $SqlSetupUser
        $env:DETENT_SETUP_SQL_PASSWORD = Convert-SecretToText $sqlSecret
        $env:DETENT_SETUP_ADMIN_EMAIL = $AdminEmail
        $env:DETENT_SETUP_ADMIN_PASSWORD = Convert-SecretToText $adminSecret
        $env:DETENT_SETUP_TRUST_SQL_CERTIFICATE = $TrustLabSqlCertificate.IsPresent.ToString().ToLowerInvariant()
        & $node 'scripts/initialize-backend.mjs'
        if ($LASTEXITCODE -ne 0) { throw "$displayName database/bootstrap setup failed." }
      } finally {
        $env:DETENT_SETUP_SQL_PASSWORD = $null
        $env:DETENT_SETUP_ADMIN_PASSWORD = $null
        $env:DETENT_SETUP_ENVIRONMENT = $null
        $adminSecret.Dispose()
      }
    } finally { Pop-Location }
    $serviceRoot = Join-Path $appRoot 'service'
    New-Item -ItemType Directory -Path $serviceRoot -Force | Out-Null
    $serviceExe = Join-Path $serviceRoot "$serviceName.exe"
    Copy-Item -LiteralPath $wrapper -Destination $serviceExe -Force
    $entry = if ($app -eq 'engage') { '--import tsx server/index.ts' } else { 'server/index.js' }
    # The Engage API serves visitors only (ENGAGE_ROLE=web); the worker service below runs the jobs and schedules.
    $roleEnv = if ($app -eq 'engage') { '<env name="ENGAGE_ROLE" value="web"/>' } else { '' }
    $serviceXml = @"
<service>
  <id>$serviceName</id><name>Detent $displayName API</name>
  <description>Detent $displayName API using SQL Server (behind IIS)</description>
  <executable>$node</executable><arguments>$entry</arguments>
  $roleEnv
  <workingdirectory>$appRoot</workingdirectory>
  <startmode>Automatic</startmode><delayedAutoStart>true</delayedAutoStart>
  <serviceaccount><domain>NT AUTHORITY</domain><user>LocalService</user></serviceaccount>
  <logpath>$dataRoot\logs</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>8</keepFiles></log>
  <onfailure action="restart" delay="10 sec"/><stoptimeout>20 sec</stoptimeout>
</service>
"@
    Set-Content -LiteralPath "$serviceRoot\$serviceName.xml" -Value $serviceXml -Encoding UTF8
    if (!$existingService) { & $serviceExe install; if ($LASTEXITCODE -ne 0) { throw 'Windows service installation failed.' } }
    & sc.exe sidtype $serviceName unrestricted | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not enable the application service SID.' }
    $serviceIdentity = New-Object Security.Principal.NTAccount("NT SERVICE\$serviceName")
    $serviceSid = $serviceIdentity.Translate([Security.Principal.SecurityIdentifier]).Value
    Set-PrivateFolder $appRoot $serviceSid 'ReadAndExecute'
    Set-PrivateFolder $dataRoot $serviceSid 'Modify'
    # Also repair existing files with protected or store-derived ACLs.
    & icacls.exe $appRoot /grant "*${serviceSid}:RX" /T /C /L /Q
    if ($LASTEXITCODE -ne 0) { throw "Could not grant $displayName service read access to all runtime files." }
    New-Item -ItemType Directory -Path "$dataRoot\logs","$dataRoot\uploads","$dataRoot\private" -Force | Out-Null
    Start-Service -Name $serviceName
    $healthPath = if ($app -eq 'engage') { '/api/health/ready' } else { '/api/health' }
    $ready = $false
    for ($attempt=0; $attempt -lt 40; $attempt++) {
      try { $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$apiPort$healthPath" -TimeoutSec 3; if ($response.StatusCode -eq 200) { $ready=$true; break } } catch {}
      Start-Sleep -Seconds 2
    }
    if (!$ready) { throw "$displayName API did not become ready. Check $dataRoot\logs." }
    if ($app -eq 'engage') {
      # Background worker service: same code, .env and data folders as the API, no visitor traffic.
      $workerExe = Join-Path $serviceRoot "$workerName.exe"
      Copy-Item -LiteralPath $wrapper -Destination $workerExe -Force
      $workerXml = @"
<service>
  <id>$workerName</id><name>Detent $displayName Worker</name>
  <description>Detent $displayName background jobs and schedules (server/worker.ts)</description>
  <executable>$node</executable><arguments>--import tsx server/worker.ts</arguments>
  <env name="ENGAGE_ROLE" value="worker"/>
  <workingdirectory>$appRoot</workingdirectory>
  <startmode>Automatic</startmode><delayedAutoStart>true</delayedAutoStart>
  <serviceaccount><domain>NT AUTHORITY</domain><user>LocalService</user></serviceaccount>
  <logpath>$dataRoot\logs</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>8</keepFiles></log>
  <onfailure action="restart" delay="10 sec"/><stoptimeout>45 sec</stoptimeout>
</service>
"@
      Set-Content -LiteralPath "$serviceRoot\$workerName.xml" -Value $workerXml -Encoding UTF8
      if (!$existingWorker) { & $workerExe install; if ($LASTEXITCODE -ne 0) { throw 'Worker service installation failed.' } }
      & sc.exe sidtype $workerName unrestricted | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'Could not enable the worker service SID.' }
      $workerSid = (New-Object Security.Principal.NTAccount("NT SERVICE\$workerName")).Translate([Security.Principal.SecurityIdentifier]).Value
      # Add the worker beside the API's own grants (Set-PrivateFolder would replace them).
      & icacls.exe $appRoot /grant "*${workerSid}:(OI)(CI)RX" /T /C /L /Q
      if ($LASTEXITCODE -ne 0) { throw 'Could not grant the worker service read access to the runtime files.' }
      & icacls.exe $dataRoot /grant "*${workerSid}:(OI)(CI)M" /T /C /L /Q
      if ($LASTEXITCODE -ne 0) { throw 'Could not grant the worker service access to the data folder.' }
      Start-Service -Name $workerName
      (Get-Service -Name $workerName).WaitForStatus('Running',[TimeSpan]::FromSeconds(30))
      # Recovery tasks, as Update-Application-Backends.ps1 registers them: callback recovery every 5 minutes and
      # calendar (booking) recovery every 15 minutes, as SYSTEM from the application folder (docs/GO-LIVE.md section 7).
      $taskSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -StartWhenAvailable
      foreach ($task in @(@{Name='CallbackRecovery';Script='scripts/recover-callbacks.ts';Minutes=5},@{Name='CalendarRecovery';Script='scripts/recover-calendar.ts';Minutes=15})) {
        $taskAction = New-ScheduledTaskAction -Execute $node -Argument ('--env-file=.env --import tsx ' + $task.Script) -WorkingDirectory $appRoot
        $taskTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $task.Minutes)
        Register-ScheduledTask -TaskName "Detent-$deploymentName-$($task.Name)" -Action $taskAction -Trigger $taskTrigger -Settings $taskSettings -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
      }
    }
    $webConfig = "C:\inetpub\detent\$deploymentName\web.config"
    Copy-Item -LiteralPath $webConfig -Destination "$dataRoot\web.config.before-api.xml" -Force
    [xml]$config = Get-Content -LiteralPath $webConfig -Raw
    $rules = $config.configuration.'system.webServer'.rewrite.rules
    $apiRule = @($rules.rule | Where-Object { $_.name -eq 'API unavailable in static deployment' -or $_.name -eq "$app API" })
    if ($apiRule.Count -ne 1) { throw 'Expected one API rule in the existing website configuration.' }
    $apiRule[0].SetAttribute('name',"$app API")
    $action = $apiRule[0].action; $action.RemoveAll(); $action.SetAttribute('type','Rewrite')
    $action.SetAttribute('url',"http://127.0.0.1:$apiPort/{R:0}"); $action.SetAttribute('appendQueryString','true')
    if (!($rules.rule | Where-Object name -eq 'HTTPS')) {
      $redirect = $config.CreateElement('rule'); $redirect.SetAttribute('name','HTTPS'); $redirect.SetAttribute('stopProcessing','true')
      $redirect.InnerXml = '<match url="(.*)" /><conditions><add input="{HTTPS}" pattern="off" /></conditions><action type="Redirect" url="https://' + $deploymentName + '.mialab.co.uk/{R:1}" redirectType="Permanent" />'
      [void]$rules.PrependChild($redirect)
    }
    $config.Save($webConfig)
    $checkArgs = @("$appRoot\scripts\check-local-iis.mjs",$app)
    if ($Environment -eq 'Dev') { $checkArgs += '--dev' }
    & $node @checkArgs
    if ($LASTEXITCODE -ne 0) { throw 'Local HTTPS API check failed.' }
    # RC2.1 speed (audit H-RC21-2): pushed chat replies only once IIS is proved to pass them on line by line (ARR
    # responseBufferLimit 0, checked through this site). Otherwise ENGAGE_TURN_PUSH stays off and chat polls as before.
    if ($app -eq 'engage') { & "$appRoot\scripts\Enable-PushedReplies.ps1" -AppRoot $appRoot -ServiceName $serviceName -Port $apiPort -Environment $Environment -Node $node }
    $configPath = 'C:\DetentDeploy\config'
    New-Item -ItemType Directory -Path $configPath -Force | Out-Null
    Set-Content -LiteralPath "$configPath\$deploymentName-api.enabled" -Value $version
    # Runners can read the enable markers but cannot create or modify them.
    Set-PrivateFolder $configPath 'S-1-5-20' 'ReadAndExecute'
    Write-Host "$displayName $Environment is ready at https://$deploymentName.mialab.co.uk. Administrator: $AdminEmail"
  }
} finally {
  $sqlSecret.Dispose()
  $env:DETENT_SETUP_SQL_PASSWORD = $null
  $env:DETENT_SETUP_ADMIN_PASSWORD = $null
}
Write-Host 'Backend setup completed. SMTP and external integrations remain to be configured in the protected .env files.'
