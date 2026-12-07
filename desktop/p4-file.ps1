<#
.SYNOPSIS
  P4 step 3: validate Claude's decisions.json, file everything into the Finanzas folder, record it, clear Supabase copies.
.DESCRIPTION
  Spec: docs/p4-desktop-inbox.md, sections 2-4. Order for every file:
    copy into place -> verify sha256 -> PATCH onedrive_path/doc_date/filed_at/kind -> DELETE storage object -> PATCH storage_path null.
  Bank files are filed only when status = parsed and p4_file_accounts reports 0 unknown lines; failed ones go to _Unsorted.
  Prints counts only (with -DryRun it also prints the planned paths). -DryRun changes nothing.
  Milestone 1 only: no transactions are inserted (see Add-P4SuggestedEntry below).
#>
[CmdletBinding()]
param(
    [string]$Root,
    [string]$StateDir,
    [string]$FakeDb,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'p4-lib.ps1')
. (Join-Path $PSScriptRoot 'p4-backend.ps1')

$exitCode = 1
try {
    $ctx = Initialize-P4Run -Root $Root -StateDir $StateDir -FakeDb $FakeDb -DryRun:$DryRun -Name 'file'
    $Root = $ctx.Root; $Work = $ctx.Work
    $inbox = Join-Path $Root '_Inbox'
    $importing = Join-Path $inbox '_Importing'
    $today = [datetime]::Today
    $tag = ''; if ($DryRun) { $tag = '[dry run] ' }

    $st = [ordered]@{ filed = 0; unsorted = 0; undecided = 0; bank_waiting = 0; missing = 0; storage_cleaned = 0; errors = 0 }
    $byFolder = @{}
    $taken = @{}

    # ---- MILESTONE 2 HOOK -------------------------------------------------------------------------
    # Milestone 2 adds the suggested entry for a filed receipt / screenshot here (a 'proposed' transaction linked to the inbox_files row).
    # Milestone 1 does NOTHING here: this script never inserts transactions.
    function Add-P4SuggestedEntry {
        param($Item, $Plan, [string]$RelPath)
        # intentionally empty (milestone 2)
    }

    function Add-P4Count {
        param([string]$Rel, [bool]$Unsorted)
        if ($Unsorted) { $st.unsorted++ } else { $st.filed++ }
        $b = Get-P4Bucket $Rel
        if ($byFolder.ContainsKey($b)) { $byFolder[$b]++ } else { $byFolder[$b] = 1 }
    }

    # Copy into place, verify, record, clear the Supabase copy. $Row = existing inbox_files row ($null -> insert, desktop drops only).
    function Complete-P4Item {
        param([string]$Id, [string]$Source, [string]$Sha, $Row, [string]$Name, [string]$Ext, [int64]$Size, $Plan, [bool]$RemoveSource, $Item)
        $rel = Get-P4FreePath -Root $Root -Rel $Plan.RelPath -Taken $taken
        if (-not (Test-P4SafeRelPath $rel)) { throw 'unsafe target path' }
        if ($DryRun) {
            $why = ''; if ($Plan.Unsorted) { $why = " (unsorted: $($Plan.Reason))" }
            Write-P4Log "${tag}would file $($Id.Substring(0, 8)) -> $rel$why"
            Add-P4Count $rel $Plan.Unsorted
            return
        }
        $dest = Join-Path $Root ($rel -replace '/', '\')
        Copy-P4Verified -Source $Source -Dest $dest -Sha $Sha
        $recorded = $false
        try {
            $now = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
            $docDate = $null; if ($Plan.DocDate) { $docDate = $Plan.DocDate }
            if ($Row) {
                $patch = @{ onedrive_path = $rel; doc_date = $docDate; filed_at = $now }
                # the robot may only classify a row whose kind is still 'other'
                if ($Plan.Kind -and ([string]$Row.kind) -eq 'other' -and $Plan.Kind -ne 'other') { $patch.kind = $Plan.Kind }
                Set-P4DbFile $Id $patch
                $recorded = $true
                if ($Row.storage_path) {
                    Remove-P4StorageFile ([string]$Row.storage_path)
                    Set-P4DbFile $Id @{ storage_path = $null }
                }
            } else {
                $kind = 'other'; if ($Plan.Kind) { $kind = $Plan.Kind }
                $nm = $Name; if ($nm.Length -gt 200) { $nm = $nm.Substring(0, 200) }
                Add-P4DbFile @{ id = $Id; origin = 'desktop'; status = 'uploaded'; kind = $kind; original_name = $nm; mime = (Get-P4Mime $Ext);
                                size_bytes = [int]$Size; sha256 = $Sha; storage_path = $null; onedrive_path = $rel; doc_date = $docDate; filed_at = $now }
                $recorded = $true
            }
        } catch {
            if (-not $recorded -and (Test-Path -LiteralPath $dest) -and ((Get-P4Sha256 $dest) -eq $Sha)) { Remove-Item -LiteralPath $dest -Force }   # undo our own fresh copy
            throw
        }
        if ($RemoveSource) { Remove-Item -LiteralPath $Source -Force }
        Add-P4Count $rel $Plan.Unsorted
        if (-not $Plan.Unsorted) { Add-P4SuggestedEntry -Item $Item -Plan $Plan -RelPath $rel }
    }

    function Get-P4RowLocalCopy {   # a bank / phone row's bytes: the _Importing copy of a desktop drop, else a download into work\
        param($Row, [string]$Ext)
        $imp = Join-Path $importing ("$($Row.id)$Ext")
        if (Test-Path -LiteralPath $imp) { return @{ Path = $imp; Remove = $true } }
        if (-not (Test-Path -LiteralPath $Work)) { [void](New-Item -ItemType Directory -Path $Work) }
        $dl = Join-Path $Work ("$($Row.id)$Ext")
        Get-P4StorageFile ([string]$Row.storage_path) $dl
        return @{ Path = $dl; Remove = $false }
    }

    # ---- 0. leftovers: filed and verified earlier, but the storage copy was not cleared --------------
    $rows = @()
    try { $rows = @(Get-P4DbFiles) } catch { $st.errors++; Write-P4Log "error listing inbox files: $($_.Exception.Message)" }
    foreach ($row in $rows) {
        if (-not ($row.onedrive_path -and $row.storage_path)) { continue }
        try {
            $copy = Join-Path $Root (([string]$row.onedrive_path) -replace '/', '\')
            if (-not (Test-P4SafeRelPath ([string]$row.onedrive_path)) -or -not (Test-Path -LiteralPath $copy -PathType Leaf) -or ((Get-P4Sha256 $copy) -ne [string]$row.sha256)) {
                throw 'filed copy missing or different; storage copy kept'
            }
            if ($DryRun) { Write-P4Log "${tag}would clear a leftover storage copy"; $st.storage_cleaned++; continue }
            Remove-P4StorageFile ([string]$row.storage_path)
            Set-P4DbFile ([string]$row.id) @{ storage_path = $null }
            $st.storage_cleaned++
        } catch { $st.errors++; Write-P4Log "error clearing a leftover: $($_.Exception.Message)" }
    }

    # ---- 1. files Claude classified ----------------------------------------------------------------
    $pending = @(Read-P4Json (Join-Path $Work 'pending.json'))
    $decisions = @(Read-P4Json (Join-Path $Work 'decisions.json'))
    $decById = @{}
    foreach ($d in $decisions) { if ($d.id) { $decById[[string]$d.id] = $d } }
    $rowsById = @{}
    foreach ($r in (@(Get-P4DbFiles))) { $rowsById[[string]$r.id] = $r }

    foreach ($it in $pending) {
        $id = [string]$it.id
        try {
            if (-not $decById.ContainsKey($id)) { $st.undecided++; continue }
            $src = [string]$it.path
            # only ever files what collect itself listed: inside work\ or at the top of _Inbox
            $okLoc = (Test-P4PathUnder $src $Work) -or ((Split-Path -Parent ([IO.Path]::GetFullPath($src))) -ieq [IO.Path]::GetFullPath($inbox).TrimEnd('\'))
            if (-not $okLoc) { throw 'source outside work\ and _Inbox' }
            if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { throw 'source file is gone' }
            $sha = [string]$it.sha256
            if (-not $DryRun -or ([string]$it.origin) -eq 'desktop') {
                if ((Get-P4Sha256 $src) -ne $sha) { throw 'source changed since collect; left alone' }
            }
            $plan = Resolve-P4Target $decById[$id] ([string]$it.name) $today
            $origin = [string]$it.origin
            $row = $null
            if ($origin -eq 'app') {
                $row = $rowsById[$id]
                if (-not $row) { throw 'row not found' }
                if ($row.onedrive_path) { throw 'row already filed' }
            } elseif ($it.existing_id) {
                $row = Get-P4DbFile ([string]$it.existing_id)
                if (-not $row) { throw 'existing row not found' }
            } else {
                $dup = Find-P4DbSha $sha
                if ($dup) { throw 'sha256 became known meanwhile; left for the next run' }
            }
            $removeSrc = ($origin -eq 'desktop')
            Complete-P4Item -Id $id -Source $src -Sha $sha -Row $row -Name ([string]$it.name) -Ext ([string]$it.ext) -Size ([int64]$it.size) `
                -Plan $plan -RemoveSource $removeSrc -Item $it
        } catch {
            $st.errors++
            Write-P4Log "error filing $($id.Substring(0, [Math]::Min(8, $id.Length))): $($_.Exception.Message)"
        }
    }

    # ---- 2. bank files (decision 5): filed from the database's own account names, no Claude involved -------
    foreach ($row in $rows) {
        if ($row.onedrive_path) { continue }
        $ext = Get-P4Ext ([string]$row.original_name)
        $isBank = (([string]$row.kind) -like 'bank_csv_*') -or (([string]$row.kind) -eq 'onemoney_csv') -or (Test-P4BankExt $ext)
        if (-not $isBank) { continue }
        $id = [string]$row.id
        try {
            $status = [string]$row.status
            $plan = $null
            if ($status -eq 'failed') {
                $plan = [pscustomobject]@{ Unsorted = $true; Reason = 'import-failed'; RelPath = ('_Inbox/_Unsorted/' + (ConvertTo-P4FileName ([string]$row.original_name))); Kind = $null; DocDate = $null }
            } elseif ($status -eq 'parsed') {
                $fa = Get-P4FileAccounts $id
                if ($null -eq $fa -or [int]$fa.unknown_lines -gt 0) { $st.bank_waiting++; continue }
                $bp = Get-P4BankPath -Accounts $fa.accounts -Ext $ext -Today $today
                if (-not $bp -or -not (Test-P4SafeRelPath $bp)) { $st.bank_waiting++; continue }
                $last = @($fa.accounts | ForEach-Object { ConvertTo-P4Date $_.to } | Where-Object { $_ } | Sort-Object)[-1]
                $plan = [pscustomobject]@{ Unsorted = $false; Reason = ''; RelPath = $bp; Kind = $null; DocDate = $last.ToString('yyyy-MM-dd') }
            } elseif ($status -eq 'uploaded') { $st.bank_waiting++; continue }   # the app has not imported it yet
            else { continue }                                                    # processed / archived: old rows, skipped silently
            if ($DryRun) {
                Complete-P4Item -Id $id -Source '' -Sha ([string]$row.sha256) -Row $row -Name ([string]$row.original_name) -Ext $ext -Size 0 -Plan $plan -RemoveSource $false -Item $row
                continue
            }
            $loc = Get-P4RowLocalCopy $row $ext
            if ((Get-P4Sha256 $loc.Path) -ne [string]$row.sha256) { throw 'bank file does not match its sha256' }
            Complete-P4Item -Id $id -Source $loc.Path -Sha ([string]$row.sha256) -Row $row -Name ([string]$row.original_name) -Ext $ext -Size 0 -Plan $plan -RemoveSource $loc.Remove -Item $row
        } catch {
            if ($_.Exception.Message -eq 'storage object not found') { $st.missing++; Write-P4Log 'stored file missing; skipped'; continue }
            $st.errors++
            Write-P4Log "error filing bank file $($id.Substring(0, [Math]::Min(8, $id.Length))): $($_.Exception.Message)"
        }
    }

    # ---- 3. empty work\ ---------------------------------------------------------------------------
    if (-not $DryRun -and (Test-Path -LiteralPath $Work)) {
        Get-ChildItem -LiteralPath $Work -Force | Remove-Item -Recurse -Force
    }

    $folders = ($byFolder.Keys | Sort-Object | ForEach-Object { "$_ $($byFolder[$_])" }) -join ', '
    if (-not $folders) { $folders = 'none' }
    Write-P4Log ("{0}file: filed {1} in total ({2}), of which unsorted {3}; no decision {4}; bank files waiting {5}; storage copies cleared {6}; stored file missing {8}; errors {7}" -f `
        $tag, $st.filed, $folders, $st.unsorted, $st.undecided, $st.bank_waiting, $st.storage_cleaned, $st.errors, $st.missing)
    if ($st.errors -eq 0) { $exitCode = 0 }
} finally {
    Disconnect-P4Db   # sign out after every run, errors and -DryRun included
}
exit $exitCode

