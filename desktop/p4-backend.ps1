# p4-backend.ps1 - every Supabase call of the desktop scripts goes through the functions in this file.
# Two modes: live (Supabase REST + storage, signed in as the robot user) and fake (-FakeDb <dir>: JSON files, for offline tests).
# Dot-source after p4-lib.ps1. The robot's password and tokens are never printed or logged.
#
# Fake backend folder layout:
#   inbox_files.json    array of rows (what the table would hold)
#   storage\<path>      storage objects (for example desktop\<id>.csv)
#   file_accounts.json  { "<file id>": { "accounts": [ {label, from, to} ], "unknown_lines": 0 } }
#   calls.log           one line per backend write (order matters for tests)

$script:P4B = @{ Mode = 'none'; Dir = $null; Url = $null; Anon = $null; Token = $null; ReadOnly = $false }

function Get-P4DefaultStateDir { return (Join-Path $env:LOCALAPPDATA 'finanzas-p4') }

function Initialize-P4Backend {
    param([string]$FakeDb, [string]$StateDir, [switch]$ReadOnly)
    $script:P4B.ReadOnly = [bool]$ReadOnly
    if ($FakeDb) {
        $script:P4B.Mode = 'fake'
        $script:P4B.Dir = $FakeDb
        return
    }
    $cfgPath = Join-Path $StateDir 'config.json'
    if (-not (Test-Path -LiteralPath $cfgPath)) { throw "No config at $cfgPath. Run desktop\p4-setup.ps1 first." }
    $cfg = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
    if (-not $cfg.supabaseUrl -or -not $cfg.anonKey -or [string]$cfg.anonKey -match '^<') { throw 'config.json needs supabaseUrl and anonKey.' }
    $script:P4B.Mode = 'live'
    $script:P4B.Url = ([string]$cfg.supabaseUrl).TrimEnd('/')
    $script:P4B.Anon = [string]$cfg.anonKey
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
}

# Robot credentials: DPAPI-encrypted file written by p4-setup.ps1 (readable only by this Windows user).
function Get-P4Credential {
    param([string]$StateDir)
    $p = Join-Path $StateDir 'robot.cred'
    if (-not (Test-Path -LiteralPath $p)) { throw "No robot.cred in $StateDir. Run desktop\p4-setup.ps1 first." }
    $c = Get-Content -LiteralPath $p -Raw | ConvertFrom-Json
    $sec = ConvertTo-SecureString -String $c.password
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    return @{ Email = [string]$c.email; Password = $plain }
}

function Connect-P4Db {
    param([string]$StateDir)
    if ($script:P4B.Mode -eq 'fake') { return }
    $cred = Get-P4Credential $StateDir
    $body = (@{ email = $cred.Email; password = $cred.Password } | ConvertTo-Json -Compress)
    $cred = $null
    try {
        $r = Invoke-RestMethod -Method Post -Uri ($script:P4B.Url + '/auth/v1/token?grant_type=password') `
            -Headers @{ apikey = $script:P4B.Anon } -ContentType 'application/json' -Body $body
    } catch { throw ('Sign-in failed (' + (Get-P4HttpStatus $_) + ').') }
    $body = $null
    if (-not $r.access_token) { throw 'Sign-in failed (no token).' }
    $script:P4B.Token = [string]$r.access_token
}

function Get-P4HttpStatus {
    param($ErrorRecord)
    try { return [string][int]$ErrorRecord.Exception.Response.StatusCode } catch { return 'network error' }
}

function Assert-P4Writable { if ($script:P4B.ReadOnly) { throw 'read-only run: a write was attempted' } }

function Get-P4Headers {
    param([hashtable]$Extra)
    $h = @{ apikey = $script:P4B.Anon; Authorization = ('Bearer ' + $script:P4B.Token) }
    if ($Extra) { foreach ($k in $Extra.Keys) { $h[$k] = $Extra[$k] } }
    return $h
}

function Invoke-P4Rest {
    param([string]$Method, [string]$PathAndQuery, $Body, [hashtable]$Extra)
    $args2 = @{ Method = $Method; Uri = ($script:P4B.Url + $PathAndQuery); Headers = (Get-P4Headers $Extra) }
    if ($null -ne $Body) {
        $args2.ContentType = 'application/json'
        $args2.Body = [Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 6 -Compress))
    }
    try { return Invoke-RestMethod @args2 } catch { throw ("$Method $($PathAndQuery.Split('?')[0]) failed (" + (Get-P4HttpStatus $_) + ').') }
}

# ---- fake-mode helpers ---------------------------------------------------------------------
function Get-P4FakeRows { return @(Read-P4Json (Join-Path $script:P4B.Dir 'inbox_files.json')) }
function Save-P4FakeRows { param($Rows) Write-P4Json (Join-Path $script:P4B.Dir 'inbox_files.json') @($Rows) }
function Add-P4FakeCall { param([string]$Line) Add-Content -LiteralPath (Join-Path $script:P4B.Dir 'calls.log') -Value $Line }

$script:P4Cols = 'id,original_name,mime,size_bytes,sha256,kind,status,storage_path,onedrive_path,origin,error'

# ---- table: inbox_files --------------------------------------------------------------------
# Rows that still hold a storage object (waiting phone uploads, desktop bank drops, filed-but-not-yet-cleared).
function Get-P4DbFiles {
    if ($script:P4B.Mode -eq 'fake') {
        return @(Get-P4FakeRows | Where-Object { $_.storage_path })
    }
    $r = Invoke-P4Rest 'GET' "/rest/v1/inbox_files?select=$($script:P4Cols)&storage_path=not.is.null&order=uploaded_at.asc&limit=1000"
    return @($r)
}

function Get-P4DbFile {
    param([string]$Id)
    if ($script:P4B.Mode -eq 'fake') { return (Get-P4FakeRows | Where-Object { $_.id -eq $Id } | Select-Object -First 1) }
    $r = Invoke-P4Rest 'GET' "/rest/v1/inbox_files?select=$($script:P4Cols)&id=eq.$([uri]::EscapeDataString($Id))&limit=1"
    return (@($r) | Select-Object -First 1)
}

function Find-P4DbSha {
    param([string]$Sha)
    if ($script:P4B.Mode -eq 'fake') { return (Get-P4FakeRows | Where-Object { $_.sha256 -eq $Sha } | Select-Object -First 1) }
    $r = Invoke-P4Rest 'GET' "/rest/v1/inbox_files?select=$($script:P4Cols)&sha256=eq.$Sha&limit=1"
    return (@($r) | Select-Object -First 1)
}

function Add-P4DbFile {
    param([hashtable]$Row)
    Assert-P4Writable
    if ($script:P4B.Mode -eq 'fake') {
        $rows = @(Get-P4FakeRows)
        if ($rows | Where-Object { $_.sha256 -eq $Row.sha256 }) { throw 'duplicate sha256' }
        if ($Row.onedrive_path -and ($rows | Where-Object { $_.onedrive_path -eq $Row.onedrive_path })) { throw 'duplicate onedrive_path' }
        if (-not $Row.storage_path -and -not $Row.onedrive_path) { throw 'row must live somewhere' }
        if ($Row.storage_path -and -not ([string]$Row.storage_path).StartsWith('desktop/')) { throw 'robot may only insert storage_path null or desktop/...' }
        $o = [pscustomobject]$Row
        Save-P4FakeRows (@($rows) + @($o))
        Add-P4FakeCall "INSERT $($Row.id)"
        return
    }
    [void](Invoke-P4Rest 'POST' '/rest/v1/inbox_files' $Row @{ Prefer = 'return=minimal' })
}

function Set-P4DbFile {
    param([string]$Id, [hashtable]$Fields)
    Assert-P4Writable
    if ($script:P4B.Mode -eq 'fake') {
        $rows = @(Get-P4FakeRows)
        $row = $rows | Where-Object { $_.id -eq $Id } | Select-Object -First 1
        if (-not $row) { throw 'PATCH matched 0 rows' }
        $allowed = 'storage_path', 'onedrive_path', 'doc_date', 'filed_at', 'kind', 'error'
        foreach ($k in $Fields.Keys) {
            if ($allowed -notcontains $k) { throw "robot may not change $k" }
            if ($k -eq 'kind' -and $row.kind -ne 'other') { throw 'robot cannot change this kind' }
            if ($k -eq 'storage_path' -and $null -ne $Fields[$k]) { throw 'robot can only clear storage_path' }
            if ($k -eq 'onedrive_path' -and $Fields[$k] -and ($rows | Where-Object { $_.onedrive_path -eq $Fields[$k] -and $_.id -ne $Id })) { throw 'duplicate onedrive_path' }
        }
        foreach ($k in $Fields.Keys) {
            if ($row.PSObject.Properties.Name -contains $k) { $row.$k = $Fields[$k] } else { $row | Add-Member -NotePropertyName $k -NotePropertyValue $Fields[$k] }
        }
        Save-P4FakeRows $rows
        Add-P4FakeCall ("PATCH $Id " + (($Fields.Keys | Sort-Object) -join ','))
        return
    }
    $r = Invoke-P4Rest 'PATCH' "/rest/v1/inbox_files?id=eq.$([uri]::EscapeDataString($Id))" $Fields @{ Prefer = 'return=representation' }
    if (@($r).Count -ne 1) { throw 'PATCH matched 0 rows' }
}

# ---- storage -------------------------------------------------------------------------------
function Get-P4StorageFile {
    param([string]$StoragePath, [string]$Dest)
    if ($script:P4B.Mode -eq 'fake') {
        $src = Join-Path (Join-Path $script:P4B.Dir 'storage') ($StoragePath -replace '/', '\')
        if (-not (Test-Path -LiteralPath $src)) { throw 'storage object not found' }
        Copy-Item -LiteralPath $src -Destination $Dest -Force
        return
    }
    $uri = $script:P4B.Url + '/storage/v1/object/authenticated/inbox/' + (($StoragePath.Split('/') | ForEach-Object { [uri]::EscapeDataString($_) }) -join '/')
    try { Invoke-WebRequest -Method Get -Uri $uri -Headers (Get-P4Headers) -OutFile $Dest -UseBasicParsing | Out-Null }
    catch { $s = Get-P4HttpStatus $_; if ($s -eq '404' -or $s -eq '400') { throw 'storage object not found' }; throw ('storage download failed (' + $s + ').') }
}

function Send-P4StorageFile {
    param([string]$StoragePath, [string]$Source, [string]$Mime)
    Assert-P4Writable
    if ($script:P4B.Mode -eq 'fake') {
        $dest = Join-Path (Join-Path $script:P4B.Dir 'storage') ($StoragePath -replace '/', '\')
        $dir = Split-Path -Parent $dest
        if (-not (Test-Path -LiteralPath $dir)) { [void](New-Item -ItemType Directory -Path $dir) }
        Copy-Item -LiteralPath $Source -Destination $dest
        Add-P4FakeCall "STORAGE_PUT $StoragePath"
        return
    }
    $uri = $script:P4B.Url + '/storage/v1/object/inbox/' + (($StoragePath.Split('/') | ForEach-Object { [uri]::EscapeDataString($_) }) -join '/')
    try { Invoke-RestMethod -Method Post -Uri $uri -Headers (Get-P4Headers @{ 'x-upsert' = 'false' }) -ContentType $Mime -InFile $Source | Out-Null }
    catch { throw ('storage upload failed (' + (Get-P4HttpStatus $_) + ').') }
}

# The server's policy only allows this once the row has an onedrive_path; the fake mimics that.
function Remove-P4StorageFile {
    param([string]$StoragePath)
    Assert-P4Writable
    if ($script:P4B.Mode -eq 'fake') {
        $row = Get-P4FakeRows | Where-Object { $_.storage_path -eq $StoragePath } | Select-Object -First 1
        if (-not $row -or -not $row.onedrive_path) { throw 'storage delete refused (not filed yet)' }
        $f = Join-Path (Join-Path $script:P4B.Dir 'storage') ($StoragePath -replace '/', '\')
        if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force }
        Add-P4FakeCall "STORAGE_DELETE $StoragePath"
        return
    }
    $uri = $script:P4B.Url + '/storage/v1/object/inbox/' + (($StoragePath.Split('/') | ForEach-Object { [uri]::EscapeDataString($_) }) -join '/')
    try { Invoke-RestMethod -Method Delete -Uri $uri -Headers (Get-P4Headers) | Out-Null }
    catch { throw ('storage delete failed (' + (Get-P4HttpStatus $_) + ').') }
}

# ---- rpc -----------------------------------------------------------------------------------
# { accounts: [{label, from, to}], unknown_lines: n }, or $null when the server refuses / the file is unknown.
function Get-P4FileAccounts {
    param([string]$Id)
    if ($script:P4B.Mode -eq 'fake') {
        $m = Join-Path $script:P4B.Dir 'file_accounts.json'
        if (-not (Test-Path -LiteralPath $m)) { return $null }
        $o = [IO.File]::ReadAllText($m) | ConvertFrom-Json
        if ($o.PSObject.Properties.Name -notcontains $Id) { return $null }
        return $o.$Id
    }
    return (Invoke-P4Rest 'POST' '/rest/v1/rpc/p4_file_accounts' @{ p_file = $Id })
}

# ---- run context (shared by collect / file) ------------------------------------------------
function Initialize-P4Run {
    param([string]$Root, [string]$StateDir, [string]$FakeDb, [switch]$DryRun, [string]$Name)
    if (-not $StateDir) { $StateDir = Get-P4DefaultStateDir }
    if (-not $Root) {
        $cfgPath = Join-Path $StateDir 'config.json'
        if (Test-Path -LiteralPath $cfgPath) { $Root = [string]((Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json).root) }
    }
    if (-not $Root) { throw 'No Finanzas folder: pass -Root or set "root" in config.json.' }
    if (-not (Test-Path -LiteralPath (Join-Path $Root '_Inbox'))) { throw 'The Finanzas folder has no _Inbox. Run desktop\p4-setup.ps1 first.' }
    $work = Join-Path $StateDir 'work'
    $logDir = Join-Path $StateDir 'log'
    if (-not $DryRun) {
        foreach ($d in $StateDir, $work, $logDir) { if (-not (Test-Path -LiteralPath $d)) { [void](New-Item -ItemType Directory -Path $d) } }
        $script:P4LogFile = Join-Path $logDir ((Get-Date).ToString('yyyy-MM-dd-HHmmss') + "-$Name.log")
    } else { $script:P4LogFile = $null }
    Initialize-P4Backend -FakeDb $FakeDb -StateDir $StateDir -ReadOnly:$DryRun
    Connect-P4Db -StateDir $StateDir
    return @{ Root = $Root; StateDir = $StateDir; Work = $work; DryRun = [bool]$DryRun }
}
