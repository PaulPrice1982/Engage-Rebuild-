# Apply tested backend code already staged by GitHub. Retain server configuration,
# encryption keys, databases, SMTP settings and private files.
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
  $service = Get-Service -Name $serviceName -ErrorAction Stop
  # Spec v3.1 SCALE-02: Engage's background worker service (installed by Install-Application-Backends.ps1) is stopped,
  # updated and started with the API. An installation without one keeps the single-process layout.
  $workerName = if ($Environment -eq 'Dev') { "Detent$($displayName)DevWorker" } else { "Detent$($displayName)Worker" }
  $worker = if ($app -eq 'engage') { Get-Service -Name $workerName -ErrorAction SilentlyContinue } else { $null }
  if ($app -eq 'engage' -and !$worker) { Write-Warning "$workerName is not installed; background jobs keep running inside the API. Run Install-Application-Backends.ps1 to add the worker service." }
  if ($app -eq 'recover') {
    $source = "$staged\backend"
    if (!(Test-Path -LiteralPath "$source\server\smtp-settings.mjs")) { Expand-Archive -LiteralPath "$staged\recover-iis.zip" -DestinationPath $staged -Force }
  } else { $source = $staged }
  foreach ($name in @('server\smtp-settings.mjs','scripts\check-local-iis.mjs')) {
    if (!(Test-Path -LiteralPath (Join-Path $source $name))) { throw 'The latest tested email-settings release has not been staged yet.' }
  }
  # This update does not change dependencies or schema. Refuse a different lockfile
  # instead of upgrading dependencies or migrating a live database implicitly.
  if ((Get-FileHash -LiteralPath "$appRoot\pnpm-lock.yaml").Hash -ne (Get-FileHash -LiteralPath "$source\pnpm-lock.yaml").Hash) {
    throw 'Dependencies have changed; review a full backend upgrade before continuing.'
  }
  $folders = @('server','scripts')
  if ($app -eq 'engage') { $folders += 'database' }
  if ($app -eq 'recover') { $folders += 'base44' }
  # Apply additive schema changes before stopping or replacing the working API.
  # Runtime credentials remain restricted; optional migration credentials exist only
  # in this administrator process and are never written into the application .env.
  if ($app -eq 'engage') {
    $previousSqlUser = $env:SQL_USER; $previousSqlPassword = $env:SQL_PASSWORD
    $migrationCode = @'
import {readFile} from 'node:fs/promises';
import sql from 'mssql';
import {database,closeDatabase} from './server/runtime/store.ts';
const dev=process.argv[2]==='Dev';
if(process.env.SQL_DATABASE!==(dev?'Detent-Engage-Dev':'Detent-Engage')||process.env.PUBLIC_ORIGIN!==(dev?'https://engage-dev.mialab.co.uk':'https://engage.mialab.co.uk'))throw Error('Migration environment mismatch.');
const pool=await database(),tx=new sql.Transaction(pool);let begun=false;
// Tables in one transaction. Then the lookup indexes after the '-- engage:index-batches' marker (database/022's
// indexes, regenerated into 001), each guarded batch in its own transaction, so building an index on a busy table
// never holds the table transaction or another index open. A re-run skips what exists. See docs/SQLSERVER-SCHEMA.md.
const parts=text=>text.split(/^GO\s*$/mi).filter(batch=>batch.replace(/--[^\n]*/g,'').trim());
try{const ddl=(await readFile(process.argv[1],'utf8')).replaceAll('\r\n','\n'),at=ddl.indexOf('\n-- engage:index-batches'),tables=parts(at<0?ddl:ddl.slice(0,at)),indexes=at<0?[]:parts(ddl.slice(at));await tx.begin();begun=true;for(const batch of tables)await new sql.Request(tx).batch(batch);await tx.commit();begun=false;for(const batch of indexes)await new sql.Request(pool).batch(batch);console.log('Engage SQL schema ready ('+indexes.length+' guarded index batches).');}catch(error){if(begun)await tx.rollback().catch(()=>{});throw error;}finally{await closeDatabase();}
'@
    Push-Location -LiteralPath $appRoot
    try {
      if ($SqlMigrationCredential) {
        $env:SQL_USER = $SqlMigrationCredential.UserName
        $env:SQL_PASSWORD = $SqlMigrationCredential.GetNetworkCredential().Password
      }
      & $node --env-file=.env --import tsx --input-type=module -e $migrationCode (Join-Path $source 'database\001-initial.sql') $Environment
      if ($LASTEXITCODE -ne 0) { throw 'SQL migration failed. The existing API was not stopped or replaced. Re-run with -SqlMigrationCredential (Get-Credential) using a SQL schema administrator.' }
    } finally {
      $env:SQL_USER = $previousSqlUser; $env:SQL_PASSWORD = $previousSqlPassword
      Pop-Location
    }
  }
  $backup = Join-Path $dataRoot ('backend-backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss-ffff'))
  New-Item -ItemType Directory -Path $backup -Force | Out-Null
  Stop-Service -Name $serviceName
  $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30))
  if ($worker) { Stop-Service -Name $workerName; $worker.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60)) }
  try {
    foreach ($folder in $folders) {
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
  # Dependencies can retain the installing administrator's ACLs (including pnpm
  # hard-linked package files). A grant on the root alone does not repair every
  # existing file. Grant only this application's service SID read/execute access.
  & sc.exe sidtype $serviceName unrestricted | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not enable the application service SID.' }
  $serviceIdentity = New-Object Security.Principal.NTAccount("NT SERVICE\$serviceName")
  $serviceSid = $serviceIdentity.Translate([Security.Principal.SecurityIdentifier]).Value
  & icacls.exe $appRoot /grant "*${serviceSid}:RX" /T /C /L /Q
  if ($LASTEXITCODE -ne 0) { throw "Could not repair $displayName service read access. The service remains stopped; check the icacls errors above." }
  if ($worker) {
    $workerSid = (New-Object Security.Principal.NTAccount("NT SERVICE\$workerName")).Translate([Security.Principal.SecurityIdentifier]).Value
    & icacls.exe $appRoot /grant "*${workerSid}:RX" /T /C /L /Q
    if ($LASTEXITCODE -ne 0) { throw "Could not repair $workerName read access. The services remain stopped; check the icacls errors above." }
  }
  Start-Service -Name $serviceName
  $healthPath = if ($app -eq 'engage') { '/api/health/ready' } else { '/api/health' }
  $port = if ($app -eq 'engage') { 3001 } else { 3002 }
  if ($Environment -eq 'Dev') { $port += 2 }
  $ready = $false
  for ($attempt=0; $attempt -lt 30; $attempt++) {
    try { $health = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port$healthPath" -TimeoutSec 3; if ($health.StatusCode -eq 200) { $ready=$true; break } } catch {}
    Start-Sleep -Seconds 2
  }
  if (!$ready) { throw "The updated $displayName API did not become ready. Check $dataRoot\logs. Previous code: $backup" }
  if ($worker) { Start-Service -Name $workerName; (Get-Service -Name $workerName).WaitForStatus('Running',[TimeSpan]::FromSeconds(30)) }
  if ($app -eq 'engage') {
    $callbackAction = New-ScheduledTaskAction -Execute $node -Argument '--env-file=.env --import tsx scripts/recover-callbacks.ts' -WorkingDirectory $appRoot
    $callbackTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
    $callbackSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -StartWhenAvailable
    Register-ScheduledTask -TaskName "Detent-$deploymentName-CallbackRecovery" -Action $callbackAction -Trigger $callbackTrigger -Settings $callbackSettings -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
  }
  $checkArgs = @("$appRoot\scripts\check-local-iis.mjs",$app)
  if ($Environment -eq 'Dev') { $checkArgs += '--dev' }
  & $node @checkArgs
  if ($LASTEXITCODE -ne 0) { throw 'The local HTTPS API check failed.' }
  Write-Host "$displayName backend updated. Previous code: $backup"
}
Write-Host 'Open Email settings in each app. Enter the SMTP password, save, then send a test email.'
