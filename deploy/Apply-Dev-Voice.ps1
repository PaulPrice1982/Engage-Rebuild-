# Install the tested conversational voice release. This script has no Live target.
[CmdletBinding()]
param([string]$PackageRoot = (Split-Path $PSScriptRoot -Parent), [switch]$ImportTaylorRoseQuestionBank, [switch]$ConfigureTaylorRoseDemoJourney, [System.Management.Automation.PSCredential]$SqlMigrationCredential)
$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run Windows PowerShell as Administrator on the IIS server to update DetentEngageDevAPI.' }
$appRoot = 'C:\Apps\Detent\engage-dev'
$dataRoot = 'C:\DetentData\engage-dev'
$serviceName = 'DetentEngageDevAPI'
$node = 'C:\DetentRuntime\node-v24.22.2-win-x64\node.exe'
$pnpm = 'C:\DetentRuntime\pnpm\node_modules\pnpm\bin\pnpm.cjs'
$source = [IO.Path]::GetFullPath($PackageRoot).TrimEnd('\')
if (!$source.StartsWith('C:\DetentDeploy\runners\engage\voice-staging\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Use the tested Dev voice package staged by GitHub.' }
foreach ($file in @('server\runtime\configure-taylor-rose-journey.ts','server\shared\configure-demo-journey.ts','server\runtime\dev-schema-review.mjs','server\runtime\apply-dev-schema.ts','database\002-dev-knowledge-telemetry.sql','database\003-transcript-import.sql','database\004-spec-v31.sql','database\005-staff-console.sql','database\007-billing.sql','database\010-provider-costs.sql','database\011-commerce.sql','database\012-conversation-audit.sql','database\013-customer-care.sql','database\014-handoff.sql','database\015-proactive-messages.sql','database\016-detent-actions.sql','database\018-seller-profile.sql','database\022-scale-indexes.sql','database\024-voice-capacity.sql','database\025-catalogue.sql','deploy\dev-schema-review.json','server\runtime\feature-schema.ts','server\runtime\retention.ts','server\functions\getAgentTelemetry\entry.ts','server\functions\manageConversationArchive\entry.ts','server\functions\manageLiveVoice\entry.ts','server\functions\manageInternalCalendar\entry.ts','server\functions\unifiedLogin\entry.ts','server\functions\transcribeAdminNote\entry.ts','server\functions\converseWithAgent\entry.ts','server\functions\manageLeads\entry.ts','server\functions\askDetent\entry.ts','server\content\engage-help.json','pnpm-lock.yaml','database\001-initial.sql')) {
 if (!(Test-Path -LiteralPath (Join-Path $source $file))) { throw 'The voice package is incomplete.' }
}
foreach ($folder in @($appRoot,$dataRoot,$source)) {
 if (!(Test-Path -LiteralPath $folder -PathType Container) -or ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Expected a real Dev application directory.' }
}
$envCheck = @'
if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)throw Error('Dev configuration mismatch. No files have been changed.');
if(Buffer.from(process.env.TOKEN_ENCRYPTION_KEY||'','base64').length!==32)throw Error('Configure the 32-byte TOKEN_ENCRYPTION_KEY before installing encrypted conversation archives.');
console.log('Confirmed Engage Dev origin, database and API port.');
'@
Push-Location -LiteralPath $appRoot
try { & $node --env-file=.env --input-type=module -e $envCheck; if ($LASTEXITCODE -ne 0) { throw 'Refusing to update an unexpected environment.' } } finally { Pop-Location }
& $node "$source\server\runtime\dev-schema-review.mjs" $source $appRoot
if ($LASTEXITCODE -ne 0) { throw 'Dev schema compatibility review failed. The running API was not changed.' }
$runtime = Join-Path $source 'voice-runtime'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
foreach ($file in @('package.json','pnpm-lock.yaml','pnpm-workspace.yaml')) { Copy-Item -LiteralPath "$source\$file" -Destination "$runtime\$file" -Force }
Push-Location -LiteralPath $runtime
try {
 & $node $pnpm install --prod --frozen-lockfile --node-linker=hoisted --package-import-method=hardlink
 if ($LASTEXITCODE -ne 0) { throw 'Production dependencies could not be prepared. The running API was not changed.' }
} finally { Pop-Location }
if (Get-ChildItem -LiteralPath "$runtime\node_modules" -Recurse -Force | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1) { throw 'Prepared dependencies must be self-contained, without junctions.' }
# Prepare the reviewed migration without replacing the running API or expanding its SQL permissions.
New-Item -ItemType Directory -Path "$runtime\server" -Force | Out-Null
Copy-Item -Path "$source\server\*" -Destination "$runtime\server" -Recurse -Force
Push-Location -LiteralPath $runtime
try {
 & $node "--env-file=$appRoot\.env" --import tsx "$runtime\server\runtime\apply-dev-schema.ts" --check $source $appRoot
 $schemaCheckExit = $LASTEXITCODE
} finally { Pop-Location }
if ($schemaCheckExit -notin @(0,10,20)) { throw 'Dev schema preflight failed. The running API was not changed.' }
if ($schemaCheckExit -ne 0) {
 if ($schemaCheckExit -eq 20 -and !$SqlMigrationCredential) {
  Write-Host 'The application SQL account has no schema-creation rights. A one-time SQL administrator credential is required to create the reviewed Dev tables (002 feature tables, 003 TranscriptImport, 004 spec v3.1 jobs and coordination, 005 staff console, 007 billing, 010 provider costs, 011 commerce, 012 conversation audit, 013 customer care, 014 handoff, 015 proactive messages, 016 Detent Actions, 022 scale indexes, 024 voice capacity index and 025 listings catalogue).'
  $SqlMigrationCredential = Get-Credential -UserName 'sa' -Message 'One-time migration for Detent-Engage-Dev only. Credentials are not saved.'
  if (!$SqlMigrationCredential) { throw 'Schema migration cancelled. The running API was not changed.' }
 }
 $savedMigrationUser = $env:DETENT_MIGRATION_SQL_USER
 $savedMigrationPassword = $env:DETENT_MIGRATION_SQL_PASSWORD
 try {
  if ($SqlMigrationCredential) {
   $env:DETENT_MIGRATION_SQL_USER = $SqlMigrationCredential.UserName
   $env:DETENT_MIGRATION_SQL_PASSWORD = $SqlMigrationCredential.GetNetworkCredential().Password
  }
  Push-Location -LiteralPath $runtime
  try {
   & $node "--env-file=$appRoot\.env" --import tsx "$runtime\server\runtime\apply-dev-schema.ts" --apply $source $appRoot
   if ($LASTEXITCODE -ne 0) { throw 'The reviewed Dev schema migration failed. The running API was not changed.' }
  } finally { Pop-Location }
 } finally {
  $env:DETENT_MIGRATION_SQL_USER = $savedMigrationUser
  $env:DETENT_MIGRATION_SQL_PASSWORD = $savedMigrationPassword
 }
 $schemaReceipt = Join-Path $dataRoot 'schema-migrations'
 New-Item -ItemType Directory -Path $schemaReceipt -Force | Out-Null
 # Every reviewed migration in server/runtime/dev-schema-review.mjs REVIEWED_MIGRATIONS gets a receipt.
 foreach ($migration in @('002-dev-knowledge-telemetry','003-transcript-import','004-spec-v31','005-staff-console','007-billing','010-provider-costs','011-commerce','012-conversation-audit','013-customer-care','014-handoff','015-proactive-messages','016-detent-actions','018-seller-profile','022-scale-indexes','024-voice-capacity','025-catalogue')) {
  @{migration=$migration;package=$source;appliedAtUtc=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $schemaReceipt ($migration + '.json')) -Encoding UTF8
 }
}
$backup = Join-Path $dataRoot ('backend-backups\voice-' + (Get-Date -Format 'yyyyMMdd-HHmmss-ffff'))
New-Item -ItemType Directory -Path $backup -Force | Out-Null
$folders = @('server','node_modules')
$files = @('package.json','pnpm-lock.yaml','pnpm-workspace.yaml')
foreach ($file in $files) { Copy-Item -LiteralPath "$appRoot\$file" -Destination "$backup\$file" }
$service = Get-Service -Name $serviceName
# Spec v3.1 SCALE-02: the background worker service, when installed, is replaced and restarted with the API.
$workerName = 'DetentEngageDevWorker'
$worker = Get-Service -Name $workerName -ErrorAction SilentlyContinue
Stop-Service -Name $serviceName
$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30))
if ($worker) { Stop-Service -Name $workerName; $worker.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60)) }
$moved = @()
try {
 foreach ($folder in $folders) {
  # Every move is bounded to the explicitly named Dev root and backup directory.
  $from = [IO.Path]::GetFullPath((Join-Path $appRoot $folder))
  $to = [IO.Path]::GetFullPath((Join-Path $backup $folder))
  if (!$from.StartsWith($appRoot+'\') -or !$to.StartsWith($dataRoot+'\backend-backups\')) { throw 'Invalid Dev backup path.' }
  Move-Item -LiteralPath $from -Destination $to
  $moved += $folder
  $next = if ($folder -eq 'node_modules') { "$runtime\node_modules" } else { "$source\server" }
  if ($folder -eq 'node_modules') {
   if ([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($next)) -ne [IO.Path]::GetPathRoot($appRoot)) { throw 'Prepared dependencies must be on the Dev application volume.' }
   Move-Item -LiteralPath $next -Destination $from
  } else { Copy-Item -LiteralPath $next -Destination $from -Recurse }
 }
 foreach ($file in $files) { Copy-Item -LiteralPath "$source\$file" -Destination "$appRoot\$file" -Force }
 $identity = New-Object Security.Principal.NTAccount("NT SERVICE\$serviceName")
 $sid = $identity.Translate([Security.Principal.SecurityIdentifier]).Value
 & icacls.exe $appRoot /grant "*${sid}:RX" /T /C /L /Q | Out-Null
 if ($LASTEXITCODE -ne 0) { throw 'Could not retain the Dev service read access.' }
 if ($worker) {
  $workerSid = (New-Object Security.Principal.NTAccount("NT SERVICE\$workerName")).Translate([Security.Principal.SecurityIdentifier]).Value
  & icacls.exe $appRoot /grant "*${workerSid}:RX" /T /C /L /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not retain the Dev worker read access.' }
 }
 Start-Service -Name $serviceName
 $ready = $false
 for ($attempt=0; $attempt -lt 20; $attempt++) {
  try { $health=Invoke-RestMethod 'http://127.0.0.1:3003/api/health/ready' -TimeoutSec 3; if ((@($health.capabilities) -contains 'conversational-voice-v1') -and (@($health.capabilities) -contains 'conversation-handoff-v1') -and (@($health.capabilities) -contains 'customer-console-v2') -and (@($health.capabilities) -contains 'spoken-forms-v1') -and (@($health.capabilities) -contains 'spoken-form-turns-v1') -and (@($health.capabilities) -contains 'customer-lead-types-v1') -and (@($health.capabilities) -contains 'calendar-availability-config-v1') -and (@($health.capabilities) -contains 'ask-detent-v1') -and (@($health.capabilities) -contains 'calendar-blocks-v1') -and (@($health.capabilities) -contains 'conversation-recovery-v1') -and (@($health.capabilities) -contains 'local-time-form-controls-v1') -and (@($health.capabilities) -contains 'callback-preference-first-v1') -and (@($health.capabilities) -contains 'engagement-bank-v1') -and (@($health.capabilities) -contains 'agent-led-editable-summary-v1') -and (@($health.capabilities) -contains 'local-phone-input-v1') -and (@($health.capabilities) -contains 'team-routing-question-bank-v1') -and (@($health.capabilities) -contains 'customer-onboarding-help-v1') -and (@($health.capabilities) -contains 'daily-knowledge-telemetry-v1') -and (@($health.capabilities) -contains 'conversational-journey-v2') -and (@($health.capabilities) -contains 'elevenlabs-voice-v1') -and (@($health.capabilities) -contains 'elevenlabs-speech-io-v2') -and (@($health.capabilities) -contains 'bd-instructions-v1') -and (@($health.capabilities) -contains 'test-harness-v1') -and (@($health.capabilities) -contains 'answer-first-qualification-v1') -and (@($health.capabilities) -contains 'assistant-behaviour-v1') -and (@($health.capabilities) -contains 'approved-scope-v1') -and (@($health.capabilities) -contains 'callback-subject-v1') -and (@($health.capabilities) -contains 'checked-response-v1') -and (@($health.capabilities) -contains 'voice-sample-v1') -and (@($health.capabilities) -contains 'platform-guardrails-v1') -and (@($health.capabilities) -contains 'bridal-speech-engine-v1') -and (@($health.capabilities) -contains 'bridal-realtime-comparison-v1') -and (@($health.capabilities) -contains 'bridal-turn-order-v1') -and (@($health.capabilities) -contains 'transcript-import-store-v1')) { $ready=$true;break } } catch {}
  Start-Sleep -Seconds 2
 }
 if (!$ready) { throw 'The voice backend did not become ready.' }
 if ($worker) { Start-Service -Name $workerName; (Get-Service -Name $workerName).WaitForStatus('Running',[TimeSpan]::FromSeconds(30)) }
 if (Test-Path -LiteralPath "$source\static\Deploy-Static.ps1") { & "$source\static\Deploy-Static.ps1" -Application engage -Environment Dev }
 Write-Host "Engage Dev voice installed. Previous code: $backup"
} catch {
 $problem=$_
 Stop-Service -Name $serviceName -ErrorAction SilentlyContinue
 if ($worker) { Stop-Service -Name $workerName -ErrorAction SilentlyContinue }
 foreach ($folder in $moved) {
  $current=[IO.Path]::GetFullPath((Join-Path $appRoot $folder));$failed=[IO.Path]::GetFullPath((Join-Path $backup ('failed-'+$folder)))
  if (!$current.StartsWith($appRoot+'\') -or !$failed.StartsWith($dataRoot+'\backend-backups\')) { throw 'Invalid Dev rollback path.' }
  if (Test-Path -LiteralPath $current) { Move-Item -LiteralPath $current -Destination $failed }
  Move-Item -LiteralPath (Join-Path $backup $folder) -Destination $current
 }
  $failedModules=[IO.Path]::GetFullPath((Join-Path $backup 'failed-node_modules'))
  $retryModules=[IO.Path]::GetFullPath((Join-Path $runtime 'node_modules'))
  if (!$failedModules.StartsWith($dataRoot+'\backend-backups\') -or !$retryModules.StartsWith($source+'\')) { throw 'Invalid staged dependency retry path.' }
  if ((Test-Path -LiteralPath $failedModules) -and !(Test-Path -LiteralPath $retryModules)) { Move-Item -LiteralPath $failedModules -Destination $retryModules }
 foreach ($file in $files) { Copy-Item -LiteralPath "$backup\$file" -Destination "$appRoot\$file" -Force }
 Start-Service -Name $serviceName
 if ($worker) { Start-Service -Name $workerName -ErrorAction SilentlyContinue }
 throw "Voice update failed and previous Dev backend was restored: $problem"
}

if ($ImportTaylorRoseQuestionBank) {
 Push-Location -LiteralPath $appRoot
 try {
  & $node --env-file=.env --import tsx server/runtime/import-taylor-rose-question-bank.ts
  if ($LASTEXITCODE -ne 0) { throw 'Dev code is installed, but the Taylor Rose question-bank import failed. Check the message above; do not assume the bank changed.' }
 } finally { Pop-Location }
}

if ($ConfigureTaylorRoseDemoJourney) {
 Push-Location -LiteralPath $appRoot
 try {
  & $node --env-file=.env --import tsx server/runtime/configure-taylor-rose-journey.ts
  if ($LASTEXITCODE -ne 0) { throw 'Dev code is installed, but the approved Taylor Rose demo settings were not applied. Review the error; do not assume the configuration changed.' }
 } finally { Pop-Location }
}

Push-Location -LiteralPath $appRoot
try {
 & $node --env-file=.env --import tsx server/runtime/migrate-assistant-behaviour.ts
 if ($LASTEXITCODE -ne 0) { throw 'Dev code is installed, but assistant behaviour migration could not complete. Retry it before reporting completion.' }
 & $node --env-file=.env --import tsx server/runtime/refresh-ask-detent-help.ts
 if ($LASTEXITCODE -ne 0) { throw 'Dev code is installed, but supplied Ask Detent guides could not be refreshed. Review the output and retry the help refresh before reporting completion.' }
} finally { Pop-Location }
