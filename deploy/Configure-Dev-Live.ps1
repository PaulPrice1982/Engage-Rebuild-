[CmdletBinding()]
param([string]$SqlServer='192.168.10.20',[int]$SqlPort=1433,[string]$SqlBackupDirectory,[string]$CertificateThumbprint,[ValidateSet('My','WebHosting')][string]$CertificateStore)
$ErrorActionPreference='Stop'
$principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run as Administrator on the web server.' }
Import-Module WebAdministration
$certificateStores=if($CertificateStore){@($CertificateStore)}else{@('My','WebHosting')}
$now=Get-Date
$certificateCandidates=@(foreach($storeName in $certificateStores){
  $storePath="Cert:\LocalMachine\$storeName"
  if(Test-Path -LiteralPath $storePath){
    foreach($certificate in Get-ChildItem -LiteralPath $storePath){
      if($CertificateThumbprint -and $certificate.Thumbprint -ne $CertificateThumbprint){continue}
      if($certificate.HasPrivateKey -and $certificate.NotBefore -le $now -and $certificate.NotAfter -gt $now -and (@($certificate.DnsNameList.Unicode) -contains '*.mialab.co.uk')){
        [pscustomobject]@{Certificate=$certificate;Store=$storeName}
      }
    }
  }
})
$selectedCertificate=$certificateCandidates|Sort-Object {$_.Certificate.NotAfter} -Descending|Select-Object -First 1
if(!$selectedCertificate){throw 'No matching valid *.mialab.co.uk certificate with a private key was found in the selected LocalMachine certificate stores (My/WebHosting).'}
$CertificateThumbprint=$selectedCertificate.Certificate.Thumbprint
$CertificateStore=$selectedCertificate.Store
Write-Host "Using HTTPS certificate $CertificateThumbprint from LocalMachine/$CertificateStore."
$apps=@('engage','recover')
$staged=@{}
foreach ($app in $apps) {
  foreach ($environment in @('Live','Dev')) {
    $suffix=if($environment -eq 'Dev'){'\dev'}else{''}
    $root="C:\DetentDeploy\runners\$app\backend-staging$suffix"
    $version=(Get-Content -LiteralPath "$root\LATEST.txt" -Raw).Trim()
    if($version -notmatch '^[a-f0-9]{40}$'){throw 'Invalid staged release.'}
    $staged["$app-$environment"]="$root\$version"
    if(!(Test-Path -LiteralPath "$root\$version\static\Deploy-Static.ps1")){throw "The tested $app $environment release has not finished staging."}
  }
  if(!(Test-Path -LiteralPath "C:\Apps\Detent\$app\.env")){throw "The existing $app configuration is missing."}
}
$secret=Read-Host 'SQL sa password for database rename, backup and Dev database creation (not saved)' -AsSecureString
$pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
$builder=New-Object System.Data.SqlClient.SqlConnectionStringBuilder
$builder['Data Source']="$SqlServer,$SqlPort"; $builder['Initial Catalog']='master'; $builder['User ID']='sa'
$builder['Password']=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
$builder['Encrypt']=$true; $builder['TrustServerCertificate']=$true; $builder['Connect Timeout']=15
$connection=New-Object System.Data.SqlClient.SqlConnection($builder.ConnectionString)
$stopped=@()
function Read-Sql([string]$Query) {
  $command=$connection.CreateCommand(); $command.CommandText=$Query; $command.CommandTimeout=120
  $adapter=New-Object System.Data.SqlClient.SqlDataAdapter($command)
  $table=New-Object System.Data.DataTable
  [void]$adapter.Fill($table)
  return ,$table
}
function Run-Sql([string]$Query) {
  $command=$connection.CreateCommand(); $command.CommandText=$Query; $command.CommandTimeout=120
  [void]$command.ExecuteNonQuery()
}
try {
  $connection.Open()
  if(!$SqlBackupDirectory){$SqlBackupDirectory=[string](Read-Sql "SELECT CONVERT(nvarchar(4000),SERVERPROPERTY('InstanceDefaultBackupPath')) AS path").Rows[0].path}
  if(!$SqlBackupDirectory){throw 'Supply -SqlBackupDirectory with an existing SQL-server-side backup folder.'}
  foreach($app in $apps){
    $display=if($app -eq 'engage'){'Engage'}else{'Recover'}
    $old="Detent-$display"; $new="$old-Live"
    $state=(Read-Sql "SELECT DB_ID(N'$old') AS old_id,DB_ID(N'$new') AS new_id").Rows[0]
    if($state.old_id -isnot [DBNull] -and $state.new_id -isnot [DBNull]){throw "Both $old and $new exist. No databases will be overwritten."}
    if($state.old_id -is [DBNull] -and $state.new_id -is [DBNull]){throw "Neither $old nor $new exists."}
    $envFile="C:\Apps\Detent\$app\.env"
    $envText=Get-Content -LiteralPath $envFile -Raw
    if($envText -match '(?m)^SQL_CONNECTION_STRING=.+$'){throw 'Review SQL_CONNECTION_STRING before renaming this database.'}
    $match=[regex]::Match($envText,'(?m)^SQL_DATABASE=(.*)$')
    if(!$match.Success -or $match.Groups[1].Value.Trim().Trim("'",'"') -notin @($old,$new)){throw "Unexpected database setting for $app. No settings will be overwritten."}
  }
  # Stop only the application services. Never force-disconnect other SQL sessions
  # or roll back another user's transaction to obtain a rename lock.
  foreach($name in @('DetentEngageAPI','DetentRecoverAPI')){
    $service=Get-Service -Name $name -ErrorAction Stop
    if($service.Status -eq 'Running'){Stop-Service -Name $name; $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30)); $stopped+=$name}
  }
  foreach($app in $apps){
    $display=if($app -eq 'engage'){'Engage'}else{'Recover'}
    $old="Detent-$display"; $new="$old-Live"; $dev="$old-Dev"
    $envFile="C:\Apps\Detent\$app\.env"
    $envText=Get-Content -LiteralPath $envFile -Raw
    $backupRoot="C:\DetentData\$app\environment-backups"
    New-Item -ItemType Directory -Path $backupRoot -Force|Out-Null
    Copy-Item -LiteralPath $envFile -Destination (Join-Path $backupRoot ((Get-Date -Format 'yyyyMMdd-HHmmss-ffff')+'.env'))
    $oldExists=(Read-Sql "SELECT DB_ID(N'$old') AS id").Rows[0].id -isnot [DBNull]
    if($oldExists){
      $sessions=(Read-Sql "SELECT session_id FROM sys.dm_exec_sessions WHERE database_id=DB_ID(N'$old') AND is_user_process=1 AND session_id<>@@SPID").Rows.Count
      if($sessions){throw "Close/disconnect SSMS query windows and other sessions using $old, then rerun. Active SQL sessions will not be terminated automatically."}
      $backupFile=$SqlBackupDirectory.TrimEnd('\')+'\'+$old+'-before-Live-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.bak'
      $quotedBackup=$backupFile.Replace("'","''")
      Run-Sql "BACKUP DATABASE [$old] TO DISK=N'$quotedBackup' WITH COPY_ONLY,CHECKSUM;"
      Run-Sql "RESTORE VERIFYONLY FROM DISK=N'$quotedBackup' WITH CHECKSUM;"
      Run-Sql "ALTER DATABASE [$old] MODIFY NAME=[$new];"
      Write-Host "Renamed $old to $new. SQL backup: $backupFile"
    }
    try { [IO.File]::WriteAllText($envFile,([regex]::Replace($envText,'(?m)^SQL_DATABASE=.*$',"SQL_DATABASE='$new'"))) }
    catch { if($oldExists){Run-Sql "ALTER DATABASE [$new] MODIFY NAME=[$old];"};throw 'Could not update the protected database configuration. The rename was reverted where possible.' }
    Run-Sql "IF DB_ID(N'$dev') IS NULL CREATE DATABASE [$dev];"
  }
} finally {
  $connection.Dispose(); $builder['Password']=''; $secret.Dispose(); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  foreach($name in $stopped){Start-Service -Name $name}
}

# Rename IIS display names in place, retaining site IDs, pools and live bindings.
[void][Reflection.Assembly]::LoadFrom("$env:windir\System32\inetsrv\Microsoft.Web.Administration.dll")
$manager=New-Object Microsoft.Web.Administration.ServerManager
$iisChanged=$false
try {
  foreach($app in $apps){
    $display=if($app -eq 'engage'){'Engage'}else{'Recover'}
    $liveName="Detent-$display-Live"; $devName="Detent-$display-Dev"
    $live=$manager.Sites[$liveName]
    if(!$live){$live=$manager.Sites["Detent-$display"];if(!$live){throw "Missing Live site for $app."};$live.Name=$liveName;$iisChanged=$true}
    $liveHttps=@($live.Bindings|Where-Object {$_.Protocol -eq 'https' -and $_.BindingInformation.EndsWith(":$app.mialab.co.uk")})
    if($liveHttps.Count -ne 1){throw 'Could not identify the existing Live HTTPS binding.'}
    # Do not invoke the SSL setter when SNI is already enabled. Even assigning
    # the same value can queue an HTTP.sys certificate rebinding transaction.
    if(([int]$liveHttps[0].SslFlags -band 1) -eq 0){
      $liveHttps[0].SslFlags=[int]$liveHttps[0].SslFlags -bor 1
      $liveHttps[0].CertificateStoreName=$CertificateStore
      $liveHttps[0].CertificateHash=$selectedCertificate.Certificate.GetCertHash()
      $iisChanged=$true
    }
    $webRoot="C:\inetpub\detent\$app-dev"
    $backupRoot="C:\DetentDeploy\backups\$app-dev"
    New-Item -ItemType Directory -Path $webRoot,$backupRoot -Force|Out-Null
    foreach($folder in @($webRoot,$backupRoot)){
      & icacls.exe $folder /grant '*S-1-5-20:(OI)(CI)M'|Out-Null
      if($LASTEXITCODE -ne 0){throw 'Could not grant the deployment runner access to the Dev folders.'}
    }
    & icacls.exe $webRoot /grant '*S-1-5-32-568:(OI)(CI)RX' '*S-1-5-17:(OI)(CI)RX'|Out-Null
    if($LASTEXITCODE -ne 0){throw 'Could not grant IIS read access to the Dev website.'}
    $dev=$manager.Sites[$devName]
    if(!$dev){
      $pool=$manager.ApplicationPools[$devName]
      if(!$pool){$pool=$manager.ApplicationPools.Add($devName);$pool.ManagedRuntimeVersion=''}
      $dev=$manager.Sites.Add($devName,'http',"*:80:$app-dev.mialab.co.uk",$webRoot)
      $dev.Applications['/'].ApplicationPoolName=$devName
      # Supply SNI, certificate hash and its real store together when creating
      # a binding; never commit a new HTTPS binding with an empty certificate.
      [void]$dev.Bindings.Add("*:443:$app-dev.mialab.co.uk",$selectedCertificate.Certificate.GetCertHash(),$CertificateStore,[Microsoft.Web.Administration.SslFlags]::Sni)
      $iisChanged=$true
    } elseif($dev.Applications['/'].VirtualDirectories['/'].PhysicalPath -ne $webRoot){throw 'The existing Dev site points to an unexpected folder.'}
    $devHttps=@($dev.Bindings|Where-Object {$_.Protocol -eq 'https' -and $_.BindingInformation.EndsWith(":$app-dev.mialab.co.uk")})
    if($devHttps.Count -ne 1){throw 'Could not identify the Dev HTTPS binding.'}
    if(([int]$devHttps[0].SslFlags -band 1) -eq 0){
      $devHttps[0].SslFlags=[int]$devHttps[0].SslFlags -bor 1
      $devHttps[0].CertificateStoreName=$CertificateStore
      $devHttps[0].CertificateHash=$selectedCertificate.Certificate.GetCertHash()
      $iisChanged=$true
    }
    if(!$dev.ServerAutoStart){$dev.ServerAutoStart=$true;$iisChanged=$true}
  }
  if($iisChanged){
    Write-Host 'Saving changed IIS site configuration.'
    $manager.CommitChanges()
  } else {Write-Host 'IIS sites and SNI are already configured; no IIS configuration commit is needed.'}
  # Register the selected certificate explicitly against each SNI binding.
  foreach($app in $apps){
    $display=if($app -eq 'engage'){'Engage'}else{'Recover'}
    foreach($environment in @('Live','Dev')){
      $hostname=if($environment -eq 'Dev'){"$app-dev.mialab.co.uk"}else{"$app.mialab.co.uk"}
      $httpsBinding=@(Get-WebBinding -Name "Detent-$display-$environment" -Protocol https|Where-Object {$_.bindingInformation.EndsWith(":$hostname")})
      if($httpsBinding.Count -ne 1){throw 'Could not identify an environment HTTPS binding.'}
      $httpsBinding[0].AddSslCertificate($CertificateThumbprint,$CertificateStore)
    }
  }
  foreach($name in @('Detent-Engage-Dev','Detent-Recover-Dev')){if($manager.Sites[$name].State -eq 'Stopped'){[void]$manager.Sites[$name].Start()}}
} finally {$manager.Dispose()}

# Apply the SMTP backend feature to Live without touching its data or .env.
$engageLive=$staged['engage-Live']
& "$engageLive\deploy\Update-Application-Backends.ps1" -Environment Live
foreach($app in $apps){
  $devStage=$staged["$app-Dev"]
  & "$devStage\static\Deploy-Static.ps1" -Application $app -Environment Dev -SkipHealthCheck
}
# Empty Dev databases get independent runtime accounts, keys and administrator
# passwords. No production data or SMTP credentials are copied into Dev.
& "$engageLive\deploy\Install-Application-Backends.ps1" -Environment Dev -TrustLabSqlCertificate
foreach($app in $apps){
  $devStage=$staged["$app-Dev"]
  & "$devStage\static\Deploy-Static.ps1" -Application $app -Environment Dev
}
Write-Host 'Dev and Live environments configured. DNS records are needed for engage-dev.mialab.co.uk and recover-dev.mialab.co.uk.'
