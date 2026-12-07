# p4-lib.ps1 - pure helpers for the P4 desktop filing scripts (Windows PowerShell 5.1).
# Dot-source this file. No network, no secrets. Source is ASCII only on purpose (PS 5.1 reads BOM-less files as ANSI).
# Spec: docs/p4-desktop-inbox.md (sections 2, 3, 4).

$script:P4Kinds    = @('receipt', 'screenshot', 'card_pdf', 'investment', 'document')
$script:P4Topics   = @('Payslips', 'Tax', 'House', 'Insurance', 'Other')
$script:P4BankExts = @('.csv', '.txt', '.tsv', '.xls')
$script:P4MinDate  = [datetime]'2000-01-01'
$script:P4LogFile  = $null

# ---- logging (counts only; callers never pass amounts, names inside file contents, IBANs) ----
function Write-P4Log {
    param([string]$Message)
    Write-Host $Message
    if ($script:P4LogFile) {
        try { Add-Content -LiteralPath $script:P4LogFile -Value ((Get-Date).ToString('s') + ' ' + $Message) } catch { }
    }
}

# ---- names ---------------------------------------------------------------------------------
# Max 40 chars; only letters, digits, spaces and - & . ' ; digit runs of 5+ removed; no '..'; no leading/trailing space or dot.
function ConvertTo-P4Name {
    param([string]$Text, [int]$Max = 40)
    if ([string]::IsNullOrEmpty($Text)) { return '' }
    $s = [regex]::Replace($Text, "[^\p{L}0-9 \-&.']", '')   # strip first, so digits that only touched across a bad char join up...
    $s = [regex]::Replace($s, '[0-9]{5,}', '')               # ...and are then removed as one run
    $s = [regex]::Replace($s, '\.{2,}', '.')
    $s = [regex]::Replace($s, ' {2,}', ' ')
    $s = $s.Trim(' ', '.')
    if ($s.Length -gt $Max) { $s = $s.Substring(0, $Max).Trim(' ', '.') }
    if ($s -match '^(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$') { $s = $s + ' file' }
    return $s
}

# Keep an original file name for _Unsorted: leaf only, no characters Windows refuses, no '..'.
function ConvertTo-P4FileName {
    param([string]$Name)
    if ([string]::IsNullOrEmpty($Name)) { return 'file' }
    $leaf = ($Name -split '[\\/]')[-1]
    $s = [regex]::Replace($leaf, '[\x00-\x1f<>:"/\\|?*]', '')
    $s = [regex]::Replace($s, '\.{2,}', '.')
    $s = $s.Trim(' ', '.')
    if ($s.Length -gt 120) {
        $ext = Get-P4Ext $s
        $s = $s.Substring(0, [Math]::Max(1, 120 - $ext.Length)).Trim(' ', '.') + $ext
    }
    if ([string]::IsNullOrEmpty($s)) { return 'file' }
    if ($s -match '^(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$') { $s = '_' + $s }
    return $s
}

# ".pdf" (lower case) or "" ; only 1-5 alphanumerics count as an extension.
function Get-P4Ext {
    param([string]$Name)
    if ($Name -match '(?i)\.([a-z0-9]{1,5})$') { return '.' + $Matches[1].ToLowerInvariant() }
    return ''
}

function Get-P4Mime {
    param([string]$Ext)
    switch ($Ext.ToLowerInvariant()) {
        '.pdf'  { 'application/pdf' }
        '.png'  { 'image/png' }
        '.jpg'  { 'image/jpeg' }
        '.jpeg' { 'image/jpeg' }
        '.heic' { 'image/heic' }
        '.webp' { 'image/webp' }
        '.gif'  { 'image/gif' }
        '.csv'  { 'text/csv' }
        '.tsv'  { 'text/tab-separated-values' }
        '.txt'  { 'text/plain' }
        '.xls'  { 'application/vnd.ms-excel' }
        default { 'application/octet-stream' }
    }
}

function Test-P4BankExt { param([string]$Ext) return ($script:P4BankExts -contains $Ext.ToLowerInvariant()) }

# ---- relative paths ------------------------------------------------------------------------
# A path relative to the Finanzas folder, '/' separated. Never under OneMoneyApp, never absolute, never '..'.
function Test-P4SafeRelPath {
    param([string]$Rel)
    if ([string]::IsNullOrWhiteSpace($Rel)) { return $false }
    if ($Rel.Length -gt 400) { return $false }
    if ($Rel -match '^[\\/]' -or $Rel.Contains('\') -or $Rel.Contains(':') -or $Rel.Contains('..')) { return $false }
    if ($Rel -match '[\x00-\x1f<>"|?*]') { return $false }
    $segs = $Rel.Split('/')
    foreach ($seg in $segs) {
        if ($seg -eq '' -or $seg -eq '.' -or $seg.Length -gt 150) { return $false }
        if ($seg -ne $seg.Trim(' ', '.')) { return $false }
    }
    if ($segs[0] -ieq 'OneMoneyApp') { return $false }
    return $true
}

# Is $Path inside $Dir (or equal)? Plain string test on full paths, case-insensitive.
function Test-P4PathUnder {
    param([string]$Path, [string]$Dir)
    $p = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    $d = [IO.Path]::GetFullPath($Dir).TrimEnd('\')
    return ($p -ieq $d) -or $p.StartsWith($d + '\', [StringComparison]::OrdinalIgnoreCase)
}

# ---- dates ---------------------------------------------------------------------------------
function ConvertTo-P4Date {
    param($Value)
    if ($null -eq $Value) { return $null }
    if ($Value -is [datetime]) { return $Value.Date }
    $s = ([string]$Value).Trim()
    if ($s -notmatch '^\d{4}-\d{2}-\d{2}$') { return $null }
    $out = [datetime]::MinValue
    if ([datetime]::TryParseExact($s, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$out)) { return $out }
    return $null
}

function Get-P4MonthSpan {   # months covered, both ends inclusive
    param([datetime]$From, [datetime]$To)
    return (($To.Year * 12 + $To.Month) - ($From.Year * 12 + $From.Month) + 1)
}

# ---- decision validation (spec section 4) --------------------------------------------------
# Returns Ok / Reason plus the cleaned fields. Anything doubtful -> not Ok -> _Inbox/_Unsorted.
function Test-P4Decision {
    param($Decision, [datetime]$Today = ([datetime]::Today))
    $r = [ordered]@{ Ok = $false; Reason = ''; Kind = $null; Topic = $null; Date = $null; DateTo = $null; Label = '' }
    if ($null -eq $Decision) { $r.Reason = 'no-decision'; return [pscustomobject]$r }
    if ([string]$Decision.confidence -ne 'high') { $r.Reason = 'low-confidence'; return [pscustomobject]$r }
    $kind = [string]$Decision.kind
    if ($script:P4Kinds -cnotcontains $kind) { $r.Reason = 'unknown-kind'; return [pscustomobject]$r }
    $r.Kind = $kind
    if ($kind -eq 'document') {
        $topic = $script:P4Topics | Where-Object { $_ -ieq ([string]$Decision.topic).Trim() } | Select-Object -First 1
        if (-not $topic) { $r.Reason = 'unknown-topic'; return [pscustomobject]$r }
        $r.Topic = $topic
    }
    $d = ConvertTo-P4Date $Decision.date
    if ($null -eq $d) { $r.Reason = 'bad-date'; return [pscustomobject]$r }
    if ($d -gt $Today.Date) { $r.Reason = 'future-date'; return [pscustomobject]$r }
    if ($d -lt $script:P4MinDate) { $r.Reason = 'old-date'; return [pscustomobject]$r }
    $r.Date = $d
    $hasTo = ($null -ne $Decision.date_to) -and (([string]$Decision.date_to).Trim() -ne '')
    if ($hasTo) {
        $dt = ConvertTo-P4Date $Decision.date_to
        if ($null -eq $dt) { $r.Reason = 'bad-date-to'; return [pscustomobject]$r }
        if ($dt -gt $Today.Date) { $r.Reason = 'future-date'; return [pscustomobject]$r }
        if ($dt -lt $d) { $r.Reason = 'date-to-before-date'; return [pscustomobject]$r }
        $r.DateTo = $dt
    }
    $label = ConvertTo-P4Name ([string]$Decision.label)
    if ($label -eq '') { $r.Reason = 'empty-label'; return [pscustomobject]$r }
    $r.Label = $label
    $r.Ok = $true
    return [pscustomobject]$r
}

# ---- path building (spec section 2) --------------------------------------------------------
# $V = Test-P4Decision result (Ok). Returns the relative path, or $null when the dates do not fit a name (-> _Unsorted).
function Get-P4DecisionPath {
    param($V, [string]$Ext)
    $last = $V.Date; if ($V.DateTo) { $last = $V.DateTo }
    $yyyy = $last.ToString('yyyy', [Globalization.CultureInfo]::InvariantCulture)
    $ym   = $last.ToString('yyyy-MM', [Globalization.CultureInfo]::InvariantCulture)
    $label = $V.Label
    switch ($V.Kind) {
        'receipt'    { return ('Receipts/{0}/{1}/{2} Receipt - {3}{4}' -f $yyyy, $last.ToString('MM'), $V.Date.ToString('yyyy-MM-dd'), $label, $Ext) }
        'screenshot' { return ('Receipts/{0}/{1}/{2} Screenshot - {3}{4}' -f $yyyy, $last.ToString('MM'), $V.Date.ToString('yyyy-MM-dd'), $label, $Ext) }
        'card_pdf'   { return ('Card statements/{0}/{1}/{2} {0}{3}' -f $label, $yyyy, $ym, $Ext) }
        'document'   { return ('Documents/{0}/{1}/{2} {3}{4}' -f $V.Topic, $yyyy, $ym, $label, $Ext) }
        'investment' {
            $span = 1; if ($V.DateTo) { $span = Get-P4MonthSpan $V.Date $V.DateTo }
            if ($span -le 1) { $name = '{0} {1} monthly report' -f $ym, $label }
            elseif ($span -le 3) { $name = '{0} to {1} {2} quarterly statement' -f $V.Date.ToString('yyyy-MM'), $ym, $label }
            elseif ($span -ge 10 -and $span -le 12) { $name = '{0}-12 {1} annual statement' -f $yyyy, $label }
            else { return $null }
            return ('Investment statements/{0}/{1}/{2}{3}' -f $label, $yyyy, $name, $Ext)
        }
    }
    return $null
}

# Bank file named from its statements (the p4_file_accounts answer): @{label; from; to} per statement.
# Month = the statement's last day (period_to); a file spanning two years goes in its last year. $null if it cannot be named.
function Get-P4BankPath {
    param($Accounts, [string]$Ext, [datetime]$Today = ([datetime]::Today))
    $labels = New-Object System.Collections.ArrayList
    $first = $null; $last = $null
    foreach ($a in @($Accounts)) {
        if ($null -eq $a) { continue }
        $l = ConvertTo-P4Name ([string]$a.label)
        if ($l -ne '' -and -not ($labels | Where-Object { $_ -ieq $l })) { [void]$labels.Add($l) }
        $to = ConvertTo-P4Date $a.to
        $from = ConvertTo-P4Date $a.from
        if ($null -eq $to) { continue }
        if ($null -eq $from -or $from -gt $to) { $from = $to }
        if ($null -eq $first -or $from -lt $first) { $first = $from }
        if ($null -eq $last -or $to -gt $last) { $last = $to }
    }
    if ($labels.Count -eq 0 -or $null -eq $last) { return $null }
    if ($last -gt $Today.Date -or $last -lt $script:P4MinDate -or $first -lt $script:P4MinDate) { return $null }
    $yyyy = $last.ToString('yyyy')
    $ymLast = $last.ToString('yyyy-MM'); $ymFirst = $first.ToString('yyyy-MM')
    $period = $ymLast; if ($ymFirst -ne $ymLast) { $period = "$ymFirst to $ymLast" }
    if ($labels.Count -eq 1) {
        return ('Bank statements/{0}/{1}/{2} {0}{3}' -f $labels[0], $yyyy, $period, $Ext)
    }
    $joined = ($labels -join ' + ')
    if ($joined.Length -gt 100) { $joined = $joined.Substring(0, 100).Trim(' ', '.', '+') }
    return ('Bank statements/Several accounts/{0}/{1} {2}{3}' -f $yyyy, $period, $joined, $Ext)
}

# Decision -> where the file goes. Always returns a safe relative path.
function Resolve-P4Target {
    param($Decision, [string]$OriginalName, [datetime]$Today = ([datetime]::Today))
    $ext = Get-P4Ext $OriginalName
    $v = Test-P4Decision $Decision $Today
    $unsorted = '_Inbox/_Unsorted/' + (ConvertTo-P4FileName $OriginalName)
    $out = [ordered]@{ Unsorted = $true; Reason = $v.Reason; RelPath = $unsorted; Kind = $null; DocDate = $null }
    if ($v.Ok) {
        $p = Get-P4DecisionPath $v $ext
        if ($null -eq $p) { $out.Reason = 'odd-period' }
        elseif (-not (Test-P4SafeRelPath $p)) { $out.Reason = 'unsafe-path' }
        else {
            $dd = $v.Date; if ($v.DateTo) { $dd = $v.DateTo }
            $out.Unsorted = $false; $out.Reason = ''; $out.RelPath = $p; $out.Kind = $v.Kind; $out.DocDate = $dd.ToString('yyyy-MM-dd')
        }
    }
    if (-not (Test-P4SafeRelPath $out.RelPath)) { $out.RelPath = '_Inbox/_Unsorted/file' }
    return [pscustomobject]$out
}

# ' (2)', ' (3)' ... before the extension when the name is taken on disk or already planned in this run.
function Get-P4FreePath {
    param([string]$Root, [string]$Rel, [hashtable]$Taken)
    if ($null -eq $Taken) { $Taken = @{} }
    $ext = Get-P4Ext $Rel
    $baseRel = $Rel.Substring(0, $Rel.Length - $ext.Length)
    $n = 1
    while ($true) {
        $cand = $baseRel + $ext
        if ($n -gt 1) { $cand = '{0} ({1}){2}' -f $baseRel, $n, $ext }
        $full = Join-Path $Root ($cand -replace '/', '\')
        if (-not $Taken.ContainsKey($cand.ToLowerInvariant()) -and -not (Test-Path -LiteralPath $full)) {
            $Taken[$cand.ToLowerInvariant()] = $true
            return $cand
        }
        $n++
        if ($n -gt 999) { throw 'too many name collisions' }
    }
}

# Folder bucket for the counts-only summary.
function Get-P4Bucket {
    param([string]$Rel)
    $s = $Rel.Split('/')
    if ($s[0] -eq 'Documents' -and $s.Count -gt 2) { return 'Documents/' + $s[1] }
    if ($s[0] -eq '_Inbox' -and $s.Count -gt 2) { return '_Inbox/' + $s[1] }
    return $s[0]
}

function Get-P4SkeletonDirs {
    return @('_Inbox', '_Inbox/_Unsorted', '_Inbox/_Importing', 'Receipts', 'Bank statements', 'Card statements', 'Investment statements',
             'Documents/Payslips', 'Documents/Tax', 'Documents/House', 'Documents/Insurance', 'Documents/Other')
}

function New-P4Skeleton {
    param([string]$Root)
    foreach ($d in (Get-P4SkeletonDirs)) {
        $p = Join-Path $Root ($d -replace '/', '\')
        if (-not (Test-Path -LiteralPath $p)) { [void](New-Item -ItemType Directory -Path $p) }
    }
}

# ---- files ---------------------------------------------------------------------------------
function Get-P4Sha256 {
    param([string]$Path)
    $sha = [Security.Cryptography.SHA256]::Create()
    $fs = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    try { $b = $sha.ComputeHash($fs) } finally { $fs.Dispose(); $sha.Dispose() }
    return ([BitConverter]::ToString($b) -replace '-', '').ToLowerInvariant()
}

# Copy without overwrite, then check the copy's sha256. On a mismatch the (fresh, ours) copy is removed and it throws.
function Copy-P4Verified {
    param([string]$Source, [string]$Dest, [string]$Sha)
    $dir = Split-Path -Parent $Dest
    if (-not (Test-Path -LiteralPath $dir)) { [void](New-Item -ItemType Directory -Path $dir) }
    [IO.File]::Copy($Source, $Dest, $false)
    if ((Get-P4Sha256 $Dest) -ne $Sha) {
        Remove-Item -LiteralPath $Dest -Force
        throw 'copy does not match (sha256)'
    }
}

# Recycle Bin only, never a hard delete. Tests set $global:P4RecycleHook (scriptblock taking the path) instead.
function Invoke-P4Recycle {
    param([string]$Path)
    if ($global:P4RecycleHook) { & $global:P4RecycleHook $Path; return }
    Add-Type -AssemblyName Microsoft.VisualBasic
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($Path,
        [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
        [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
}

# Drop-folder files the run must not touch: hidden/system, editor/sync temp files, still being written.
function Test-P4IgnoredDrop {
    param([IO.FileInfo]$File, [int]$MinAgeSeconds = 30)
    if ($File.Attributes -band ([IO.FileAttributes]::Hidden -bor [IO.FileAttributes]::System)) { return $true }
    if ($File.Name -match '^(~\$|\.)' -or $File.Name -match '(?i)^(desktop\.ini|thumbs\.db)$') { return $true }
    if ($File.Extension -match '(?i)^\.(tmp|crdownload|part|partial|download)$') { return $true }
    if ($File.Length -eq 0) { return $true }
    if (((Get-Date) - $File.LastWriteTime).TotalSeconds -lt $MinAgeSeconds) { return $true }
    return $false
}

# ---- json ----------------------------------------------------------------------------------
function Read-P4Json {   # always an array
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return @() }
    $raw = [IO.File]::ReadAllText($Path)
    if ([string]::IsNullOrWhiteSpace($raw)) { return @() }
    $o = $raw | ConvertFrom-Json
    $list = New-Object System.Collections.ArrayList
    foreach ($x in @($o)) { if ($null -ne $x) { if ($x -is [array]) { foreach ($y in $x) { [void]$list.Add($y) } } else { [void]$list.Add($x) } } }
    return $list.ToArray()
}

function Write-P4Json {
    param([string]$Path, $Value)
    $json = ConvertTo-Json -InputObject $Value -Depth 8
    [IO.File]::WriteAllText($Path, $json, (New-Object Text.UTF8Encoding $false))
}
