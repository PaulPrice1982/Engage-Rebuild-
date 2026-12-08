# Apply tested backend code already staged by GitHub. Retain server configuration,
# encryption keys, databases, SMTP settings and private files.
# RC2: for Engage this script installs the database schema through the same reviewed path as docs/GO-LIVE.md section 5
# (scripts/prod-schema.ts: 001-initial.sql, then every migration in REVIEWED_MIGRATIONS, checksums checked first), stops
# and starts the worker with the API, publishes the staged website only once the new API reports this release, and
# registers the callback and calendar recovery tasks. Service names: DetentEngageAPI and DetentEngageWorker (Live),
# DetentEngageDevAPI and DetentEngageDevWorker (Dev), the same as Install-Application-Backends.ps1 and deploy/*.xml.
[CmdletBinding()]
param([ValidateSet('engage','recover','both')][string]$Application = 'both', [ValidateSet('Live','Dev')][string]$Environment = 'Live', [PSCredential]$SqlMigrationCredential)
$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run Windows PowerShell as Administrator on the IIS server.' }
$apps = if ($Application -eq 'both') { @('engage','recover') } else { @($Application) }
$node = 'C:\DetentRuntime\node-v24.22.2-win-x64\node.exe'
foreach ($app in $apps) {
  $displayName = if ($app -eq 'engage') { 'Engage' } else { 'Recover' }
  $deploymentName = if ($Environment -eq 'Dev') { "$app-dev" } else { $app }
  $stageSuffix = if ($Environment -eq 'Dev') { '\dev' } else { '' }
  $serviceName = if ($Environment -eq 'Dev') { "Detent$($displayName)DevAPI" } else { "Detent$($displayName)API" }
  $appRoot = "C:\Apps\Detent\$deploymentName"
  $dataRoot = "C:\DetentData\$deploymentName"
  $version = (Get-Content -LiteralPath "C:\DetentDeploy\runners\$app\backend-staging$stageSuffix\LATEST.txt" -Raw).Trim()
  if ($version -notmatch '^[a-f0-9]{40}$') { throw 'Invalid staged commit.' }
  $staged = "C:\DetentDeploy\runners\$app\backend-staging$stageSuffix\$version"
  if (!(Test-Path -LiteralPath "$appRoot\.env")) { throw "$displayName has not been installed yet." }
  # An install made by hand from the old deploy/EngageService.xml used the service id DetentEngage. Every script and XML
  # file now uses DetentEngageAPI. Stop here, before anything changes, and say how to move to the new name.
  $legacyName = "Detent$displayName"
  if ($Environment -eq 'Live' -and !(Get-Service -Name $serviceName -ErrorAction SilentlyContinue) -and (Get-Service -Name $legacyName -ErrorAction SilentlyContinue)) {
    throw "This server runs the API as the old service $legacyName. Run Install-Application-Backends.ps1 -Application $app once: it stops and removes $legacyName and installs $serviceName with the same folder, .env and data. Nothing has been changed."
  }
  $service = Get-Service -Name $serviceName -ErrorAction Stop
  # Spec v3.1 SCALE-02: Engage's background worker service runs the uploads, analysis and every scheduled job (daily
  # retention, billing and plan changes, usage alerts, audit checkpoint, booking upkeep). The API service runs with
  # ENGAGE_ROLE=web and does none of them, so an Engage server without the worker would silently run no jobs.
  $workerName = if ($Environment -eq 'Dev') { "Detent$($displayName)DevWorker" } else { "Detent$($displayName)Worker" }
  $worker = if ($app -eq 'engage') { Get-Service -Name $workerName -ErrorAction SilentlyContinue } else { $null }
  if ($app -eq 'engage' -and !$worker) { throw "$workerName is not installed, so no background or scheduled job would run. Run Install-Application-Backends.ps1 -Application engage -Environment $Environment once to add it. Nothing has been changed." }
  if ($app -eq 'recover') {
    $source = "$staged\backend"
    if (!(Test-Path -LiteralPath "$source\server\smtp-settings.mjs")) { Expand-Archive -LiteralPath "$staged\recover-iis.zip" -DestinationPath $staged -Force }
  } else { $source = $staged }
  foreach ($name in @('server\smtp-settings.mjs','scripts\check-local-iis.mjs')) {
    if (!(Test-Path -LiteralPath (Join-Path $source $name))) { throw 'The latest tested email-settings release has not been staged yet.' }
  }
  # This update does not change dependencies. Refuse a different lockfile instead of upgrading them implicitly.
  if ((Get-FileHash -LiteralPath "$appRoot\pnpm-lock.yaml").Hash -ne (Get-FileHash -LiteralPath "$source\pnpm-lock.yaml").Hash) {
    throw 'Dependencies have changed; review a full backend upgrade before continuing.'
  }
  $folders = @('server','scripts')
  if ($app -eq 'engage') { $folders += @('database','deploy') }
  if ($app -eq 'recover') { $folders += 'base44' }
  # Apply additive schema changes before stopping or replacing the working API, through the reviewed path
  # (scripts/prod-schema.ts). Runtime credentials remain restricted; optional migration credentials exist only in this
  # administrator process and are never written into the application .env.
  if ($app -eq 'engage') {
    foreach ($name in @('scripts\prod-schema.ts','deploy\dev-schema-review.json','database\001-initial.sql')) {
      if (!(Test-Path -LiteralPath (Join-Path $source $name))) { throw "The staged release is missing $name. Wait for the latest GitHub workflow." }
    }
    Push-Location -LiteralPath $appRoot
    try {
      # The database is the one this server is configured for: SQL_DATABASE in .env, whatever its name
      # (the installer writes Detent-Engage-Live; older servers use Detent-Engage). Refuse only when it is empty.
      $database = (& $node --env-file=.env -e "process.stdout.write(String(process.env.SQL_DATABASE||'').trim())" | Out-String).Trim()
      if ($LASTEXITCODE -ne 0 -or !$database) { throw "SQL_DATABASE is empty in $appRoot\.env. Set it to this server's Engage database name, then run this script again. Nothing has been changed." }
      # The staged schema tool runs from a copy inside the application folder, so it uses the installed packages
      # (the lockfile is identical, checked above) and the staged SQL, manifest and code. The copy is removed after.
      $schemaRoot = Join-Path $appRoot ('schema-update\' + $version)
      if (Test-Path -LiteralPath $schemaRoot) { Remove-Item -LiteralPath $schemaRoot -Recurse -Force }
      foreach ($folder in @('server','scripts','database','deploy')) {
        & robocopy.exe (Join-Path $source $folder) (Join-Path $schemaRoot $folder) /E /XJ /R:2 /W:2 /NFL /NDL /NJH /NJS
        if ($LASTEXITCODE -ge 8) { throw 'Could not prepare the staged schema tool. Nothing has been changed.' }
      }
      $schemaTool = Join-Path $schemaRoot 'scripts\prod-schema.ts'
      try {
        & $node --env-file=.env --import tsx $schemaTool --check
        $checkExit = $LASTEXITCODE
        if ($checkExit -eq 3) {
          if ($SqlMigrationCredential) {
            $env:DETENT_MIGRATION_SQL_USER = $SqlMigrationCredential.UserName
            $env:DETENT_MIGRATION_SQL_PASSWORD = $SqlMigrationCredential.GetNetworkCredential().Password
          }
          & $node --env-file=.env --import tsx $schemaTool --apply --database $database
          if ($LASTEXITCODE -ne 0) { throw 'SQL schema install failed. The existing API was not stopped or replaced. Re-run with -SqlMigrationCredential (Get-Credential) using a SQL schema administrator.' }
          & $node --env-file=.env --import tsx $schemaTool --check
          if ($LASTEXITCODE -ne 0) { throw 'The schema check still fails after the install. The existing API was not stopped or replaced. Contact engineering.' }
        } elseif ($checkExit -ne 0) { throw 'The schema review or check failed. The existing API was not stopped or replaced.' }
      } finally {
        Remove-Item Env:DETENT_MIGRATION_SQL_USER, Env:DETENT_MIGRATION_SQL_PASSWORD -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath (Join-Path $appRoot 'schema-update') -Recurse -Force -ErrorAction SilentlyContinue
      }
    } finally { Pop-Location }
  }
  $backup = Join-Path $dataRoot ('backend-backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss-ffff'))
  New-Item -ItemType Directory -Path $backup -Force | Out-Null
  # Stop the worker first, so no job is half-way through when the API's code is replaced, then the API.
  if ($worker) { Stop-Service -Name $workerName; $worker.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60)) }
  Stop-Service -Name $serviceName
  $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30))
  try {
    foreach ($folder in $folders) {
      if (!(Test-Path -LiteralPath (Join-Path $appRoot $folder))) { continue }
      & robocopy.exe (Join-Path $appRoot $folder) (Join-Path $backup $folder) /E /XJ /R:2 /W:2 /NFL /NDL /NJH /NJS
      if ($LASTEXITCODE -ge 8) { throw 'Backend code backup failed.' }
    }
    foreach ($folder in $folders) {
      & robocopy.exe (Join-Path $source $folder) (Join-Path $appRoot $folder) /E /XJ /R:2 /W:2 /NFL /NDL /NJH /NJS
      if ($LASTEXITCODE -ge 8) { throw 'Backend code update failed.' }
    }
  } catch {
    Start-Service -Name $serviceName -ErrorAction SilentlyContinue
    if ($worker) { Start-Service -Name $workerName -ErrorAction SilentlyContinue }
    throw "Backend update failed. Previous code: $backup"
  }
  # Dependencies can retain the installing administrator's ACLs (including pnpm hard-linked package files). A grant on
  # the root alone does not repair every existing file. Each service gets read access to the code and change access to
  # the data folder (uploads, logs, ledger, audit anchors), by its own service SID, beside the other's grants.
  & sc.exe sidtype $serviceName unrestricted | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not enable the application service SID.' }
  $serviceSid = (New-Object Security.Principal.NTAccount("NT SERVICE\$serviceName")).Translate([Security.Principal.SecurityIdentifier]).Value
  & icacls.exe $appRoot /grant "*${serviceSid}:RX" /T /C /L /Q
  if ($LASTEXITCODE -ne 0) { throw "Could not repair $displayName service read access. The service remains stopped; check the icacls errors above." }
  & icacls.exe $dataRoot /grant "*${serviceSid}:(OI)(CI)M" /T /C /L /Q
  if ($LASTEXITCODE -ne 0) { throw "Could not repair $displayName service access to $dataRoot. The service remains stopped; check the icacls errors above." }
  if ($worker) {
    & sc.exe sidtype $workerName unrestricted | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not enable the worker service SID.' }
    $workerSid = (New-Object Security.Principal.NTAccount("NT SERVICE\$workerName")).Translate([Security.Principal.SecurityIdentifier]).Value
    & icacls.exe $appRoot /grant "*${workerSid}:(OI)(CI)RX" /T /C /L /Q
    if ($LASTEXITCODE -ne 0) { throw "Could not repair $workerName read access. The services remain stopped; check the icacls errors above." }
    & icacls.exe $dataRoot /grant "*${workerSid}:(OI)(CI)M" /T /C /L /Q
    if ($LASTEXITCODE -ne 0) { throw "Could not repair $workerName access to $dataRoot. The services remain stopped; check the icacls errors above." }
  }
  Start-Service -Name $serviceName
  $healthPath = if ($app -eq 'engage') { '/api/health/ready' } else { '/api/health' }
  $port = if ($app -eq 'engage') { 3001 } else { 3002 }
  if ($Environment -eq 'Dev') { $port += 2 }
  # RC2 security checklist item 8: the API listens on 0.0.0.0, and this rule blocks its port from every other computer.
  # IIS on this server reaches it at 127.0.0.1, and Windows Firewall does not filter loopback traffic, so IIS is not
  # affected. A block rule wins over any allow rule (for example one Windows added for node.exe). Idempotent: the rule
  # is replaced each run, so the port always matches this environment's API port.
  $firewallRule = "Detent-$deploymentName-API-block-remote"
  Get-NetFirewallRule -Name $firewallRule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -Name $firewallRule -DisplayName "Detent $displayName $Environment API: block port $port from other computers" -Direction Inbound -Protocol TCP -LocalPort $port -RemoteAddress Any -Action Block -Profile Any | Out-Null
  $ready = $false
  $runningRelease = ''
  for ($attempt=0; $attempt -lt 30; $attempt++) {
    try { $health = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port$healthPath" -TimeoutSec 3; if ($health.StatusCode -eq 200) { $ready=$true; if ($app -eq 'engage') { $runningRelease = [string](($health.Content | ConvertFrom-Json).release) }; break } } catch {}
    Start-Sleep -Seconds 2
  }
  if (!$ready) { throw "The updated $displayName API did not become ready. Check $dataRoot\logs. Previous code: $backup" }
  # Only the new API may serve the new website: it must report the staged release (server/release.json).
  if ($app -eq 'engage' -and $runningRelease -ne $version) { throw "The API reports release '$runningRelease', not the staged $version. The website was not published. Check $dataRoot\logs. Previous code: $backup" }
  if ($worker) { Start-Service -Name $workerName; (Get-Service -Name $workerName).WaitForStatus('Running',[TimeSpan]::FromSeconds(30)) }
  if ($app -eq 'engage') {
    # Recovery tasks run outside both services, as SYSTEM, from the application folder: callback recovery every
    # 5 minutes and calendar (booking) recovery every 15 minutes (docs/GO-LIVE.md section 7). -Force updates them in place.
    $taskSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -StartWhenAvailable
    foreach ($task in @(@{Name='CallbackRecovery';Script='scripts/recover-callbacks.ts';Minutes=5},@{Name='CalendarRecovery';Script='scripts/recover-calendar.ts';Minutes=15})) {
      $taskAction = New-ScheduledTaskAction -Execute $node -Argument ('--env-file=.env --import tsx ' + $task.Script) -WorkingDirectory $appRoot
      $taskTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $task.Minutes)
      Register-ScheduledTask -TaskName "Detent-$deploymentName-$($task.Name)" -Action $taskAction -Trigger $taskTrigger -Settings $taskSettings -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
    }
  }
  $checkArgs = @("$appRoot\scripts\check-local-iis.mjs",$app)
  if ($Environment -eq 'Dev') { $checkArgs += '--dev' }
  & $node @checkArgs
  if ($LASTEXITCODE -ne 0) { throw 'The local HTTPS API check failed.' }
  # RC2.1 speed (audit H-RC21-2): pushed chat replies only once IIS is proved to pass them on line by line (ARR
  # responseBufferLimit 0, checked through this site). Otherwise ENGAGE_TURN_PUSH stays off and chat polls as before.
  if ($app -eq 'engage') { & "$appRoot\scripts\Enable-PushedReplies.ps1" -AppRoot $appRoot -ServiceName $serviceName -Port $port -Environment $Environment -Node $node }
  # The website files staged with this release are published only now, after the new API reported the same release.
  # The GitHub workflow never publishes them ahead of it (.github/workflows/build.yml).
  $staticPublisher = "$staged\static\Deploy-Static.ps1"
  if ($app -eq 'engage' -and (Test-Path -LiteralPath $staticPublisher)) {
    & $staticPublisher -Application engage -Environment $Environment
    if ($LASTEXITCODE -ne 0) { throw "The new API is running, but publishing the website failed. Run $staticPublisher -Application engage -Environment $Environment again." }
  }
  Write-Host "$displayName backend updated. Previous code: $backup"
}
Write-Host 'Open Email settings in each app. Enter the SMTP password, save, then send a test email.'
