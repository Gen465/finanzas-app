<#
.SYNOPSIS
  P4 step 1: handle desktop drops in _Inbox, download phone uploads that need classifying, write work\pending.json.
.DESCRIPTION
  Spec: docs/p4-desktop-inbox.md, sections 3-4. Prints counts only (never file contents, amounts or IBANs).
  -DryRun    prints the plan and changes nothing (no files, no database, no storage).
  -Root      any folder standing in for OneDrive\01 Finanzas (default: "root" in config.json).
  -StateDir  default %LOCALAPPDATA%\finanzas-p4 (config.json, robot.cred, work\, log\).
  -FakeDb    offline test backend (a folder of JSON files), see p4-backend.ps1.
#>
[CmdletBinding()]
param(
    [string]$Root,
    [string]$StateDir,
    [string]$FakeDb,
    [switch]$DryRun,
    [int]$MinAgeSeconds = 30
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'p4-lib.ps1')
. (Join-Path $PSScriptRoot 'p4-backend.ps1')

$exitCode = 1
try {
    $ctx = Initialize-P4Run -Root $Root -StateDir $StateDir -FakeDb $FakeDb -DryRun:$DryRun -Name 'collect'
    $Root = $ctx.Root; $Work = $ctx.Work
    $inbox = Join-Path $Root '_Inbox'
    $importing = Join-Path $inbox '_Importing'

    $st = [ordered]@{ seen = 0; ignored = 0; duplicates_recycled = 0; bank_staged = 0; to_classify = 0; phone_downloaded = 0; known_pending = 0; missing = 0; errors = 0 }
    $pending = New-Object System.Collections.ArrayList
    $seenSha = @{}
    $tag = ''; if ($DryRun) { $tag = '[dry run] ' }

    # A stale decisions.json from an earlier run must never apply to this one.
    if (-not $DryRun) {
        if (-not (Test-Path -LiteralPath $Work)) { [void](New-Item -ItemType Directory -Path $Work) }
        Remove-Item -LiteralPath (Join-Path $Work 'decisions.json') -Force -ErrorAction SilentlyContinue
    }

    # ---- 3b. desktop drops (top level of _Inbox only) --------------------------------------------
    $drops = @(Get-ChildItem -LiteralPath $inbox -File -Force | Sort-Object Name)
    foreach ($f in $drops) {
        $st.seen++
        if (Test-P4IgnoredDrop $f $MinAgeSeconds) { $st.ignored++; continue }
        try {
            $sha = Get-P4Sha256 $f.FullName
            if ($seenSha.ContainsKey($sha)) { $st.known_pending++; Write-P4Log "${tag}drop: same content twice in _Inbox; second one waits for the next run"; continue }
            $seenSha[$sha] = $true
            $ext = Get-P4Ext $f.Name
            $row = Find-P4DbSha $sha
            $existingId = $null
            if ($row) {
                if ($row.onedrive_path) {
                    $copy = Join-Path $Root (([string]$row.onedrive_path) -replace '/', '\')
                    $copyOk = (Test-P4SafeRelPath ([string]$row.onedrive_path)) -and (Test-Path -LiteralPath $copy -PathType Leaf) -and
                              ($copy -ine $f.FullName) -and ((Get-P4Sha256 $copy) -eq $sha)
                    if ($copyOk) {
                        # decision 12: the filed copy is there and identical -> the dropped duplicate goes to the Recycle Bin
                        if ($DryRun) { Write-P4Log "${tag}drop: duplicate of a filed file -> Recycle Bin" } else { Invoke-P4Recycle $f.FullName }
                        $st.duplicates_recycled++
                        continue
                    }
                    # recorded copy missing or different: file the dropped file in its place (the existing row is updated, not duplicated)
                    if (Test-P4BankExt $ext) { $st.known_pending++; $st.errors++; Write-P4Log "${tag}drop: known bank file whose filed copy is missing; needs attention"; continue }
                    $existingId = [string]$row.id
                } else {
                    $st.known_pending++
                    Write-P4Log "${tag}drop: already known and still waiting (not filed yet); left in _Inbox"
                    continue
                }
            }
            if (Test-P4BankExt $ext) {
                # 3b.3: bank files are imported by the app. Upload to storage, add the row, park the file in _Importing.
                $id = [guid]::NewGuid().ToString()
                $storagePath = "desktop/$id$ext"
                if ($DryRun) { Write-P4Log "${tag}drop: bank file -> storage $storagePath, local move to _Inbox\_Importing"; $st.bank_staged++; continue }
                Send-P4StorageFile $storagePath $f.FullName (Get-P4Mime $ext)
                Add-P4DbFile @{ id = $id; storage_path = $storagePath; original_name = (ConvertTo-P4FileName $f.Name); mime = (Get-P4Mime $ext);
                                size_bytes = [int]$f.Length; sha256 = $sha; kind = 'other'; status = 'uploaded'; origin = 'desktop' }
                if (-not (Test-Path -LiteralPath $importing)) { [void](New-Item -ItemType Directory -Path $importing) }
                [IO.File]::Move($f.FullName, (Join-Path $importing "$id$ext"))
                $st.bank_staged++
                continue
            }
            $newId = $existingId; if (-not $newId) { $newId = [guid]::NewGuid().ToString() }
            [void]$pending.Add([ordered]@{ id = $newId; origin = 'desktop'; path = $f.FullName; name = (ConvertTo-P4FileName $f.Name); ext = $ext;
                                           sha256 = $sha; size = [int64]$f.Length; existing_id = $existingId })
            $st.to_classify++
        } catch {
            $st.errors++
            Write-P4Log "${tag}error on a dropped file: $($_.Exception.GetType().Name)"
            Write-Verbose $_.Exception.Message
        }
    }

    # ---- 3a. phone uploads that still sit in Supabase storage and are not filed ---------------------
    $rows = @()
    try { $rows = @(Get-P4DbFiles) } catch { $st.errors++; Write-P4Log "${tag}error listing inbox files: $($_.Exception.Message)" }
    foreach ($row in $rows) {
        if ($row.onedrive_path) { continue }                                    # filed already; p4-file clears its storage copy
        if (([string]$row.status) -ne 'uploaded') { continue }                 # processed / archived / parsed / failed rows are not waiting for a classification
        $ext = Get-P4Ext ([string]$row.original_name)
        if (([string]$row.kind) -like 'bank_csv_*' -or ([string]$row.kind) -eq 'onemoney_csv' -or (Test-P4BankExt $ext)) { continue }   # bank files need no Claude
        if ($seenSha.ContainsKey([string]$row.sha256)) { continue }
        $seenSha[[string]$row.sha256] = $true
        $local = Join-Path $Work ("$($row.id)$ext")
        if ($DryRun) { Write-P4Log "${tag}phone upload: would download and list for classifying"; $st.phone_downloaded++; $st.to_classify++; continue }
        try {
            try { Get-P4StorageFile ([string]$row.storage_path) $local } catch { if ($_.Exception.Message -eq 'storage object not found') { $st.missing++; Write-P4Log 'stored file missing; skipped'; continue }; throw }
            if ((Get-P4Sha256 $local) -ne [string]$row.sha256) { Remove-Item -LiteralPath $local -Force; throw 'download does not match its sha256' }
            $st.phone_downloaded++
            [void]$pending.Add([ordered]@{ id = [string]$row.id; origin = 'app'; path = $local; name = (ConvertTo-P4FileName ([string]$row.original_name)); ext = $ext;
                                           sha256 = [string]$row.sha256; size = [int64](Get-Item -LiteralPath $local).Length; existing_id = $null })
            $st.to_classify++
        } catch {
            $st.errors++
            Write-P4Log "error on a phone upload: $($_.Exception.Message)"
        }
    }

    if (-not $DryRun) { Write-P4Json (Join-Path $Work 'pending.json') @($pending) }

    Write-P4Log ("{0}collect: seen {1}, ignored {2}, duplicates to Recycle Bin {3}, bank files staged {4}, phone uploads downloaded {5}, to classify {6}, waiting {7}, stored file missing {9}, errors {8}" -f `
        $tag, $st.seen, $st.ignored, $st.duplicates_recycled, $st.bank_staged, $st.phone_downloaded, $st.to_classify, $st.known_pending, $st.errors, $st.missing)
    if ($st.errors -eq 0) { $exitCode = 0 }
} finally {
    Disconnect-P4Db   # sign out after every run, errors and -DryRun included
}
exit $exitCode

