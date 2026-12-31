<#
.SYNOPSIS
  One-time setup, run by the owner in their own terminal. Claude never runs this and never sees the password.
.DESCRIPTION
  1. Asks for the Supabase URL + anon key (public by design) and the Finanzas folder, writes %LOCALAPPDATA%\finanzas-p4\config.json
     (unless one exists).
  2. Asks for the robot's email and password (Read-Host -AsSecureString) and stores them encrypted with Windows DPAPI in
     %LOCALAPPDATA%\finanzas-p4\robot.cred (readable only by this Windows user on this PC).
  3. Tests the sign-in (POST <url>/auth/v1/token?grant_type=password). Prints only OK / failed, never the password or a token.
  4. Creates the folder skeleton under the Finanzas folder (never touches OneMoneyApp).
#>
[CmdletBinding()]
param([string]$StateDir)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'p4-lib.ps1')
. (Join-Path $PSScriptRoot 'p4-backend.ps1')

if (-not $StateDir) { $StateDir = Get-P4DefaultStateDir }
if (-not (Test-Path -LiteralPath $StateDir)) { [void](New-Item -ItemType Directory -Path $StateDir) }
$cfgPath = Join-Path $StateDir 'config.json'

# ---- config ----
if (Test-Path -LiteralPath $cfgPath) {
    Write-Host "Using the existing config: $cfgPath"
    $cfg = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
} else {
    $url = (Read-Host 'Supabase project URL (https://<ref>.supabase.co)').Trim()
    $anon = (Read-Host 'Supabase anon (public) key').Trim()
    $defRoot = ''
    if ($env:OneDrive) {
        $defRoot = Join-Path $env:OneDrive '01 Finanzas'
        $oldRoot = Join-Path $env:OneDrive 'Finanzas'
        if (-not (Test-Path -LiteralPath $defRoot) -and (Test-Path -LiteralPath $oldRoot)) { $defRoot = $oldRoot }
    }
    $rootIn = (Read-Host "Finanzas folder [$defRoot]").Trim()
    if (-not $rootIn) { $rootIn = $defRoot }
    if (-not $url -or -not $anon -or -not $rootIn) { throw 'URL, key and folder are all needed.' }
    $cfg = [pscustomobject]@{ supabaseUrl = $url; anonKey = $anon; root = $rootIn }
    Write-P4Json $cfgPath $cfg
    Write-Host "Config saved: $cfgPath"
}

# ---- robot credentials (DPAPI) ----
$email = (Read-Host 'Robot email').Trim()
$pw = Read-Host 'Robot password' -AsSecureString
if (-not $email -or $pw.Length -eq 0) { throw 'Email and password are needed.' }
$enc = $pw | ConvertFrom-SecureString          # DPAPI: only this Windows user on this PC can decrypt it
Write-P4Json (Join-Path $StateDir 'robot.cred') ([pscustomobject]@{ email = $email; password = $enc })
$pw.Dispose(); $enc = $null

# ---- test the sign-in ----
Initialize-P4Backend -StateDir $StateDir
try { Connect-P4Db -StateDir $StateDir; Write-Host 'Sign-in test: OK' }
catch { Write-Host ('Sign-in test: FAILED. ' + $_.Exception.Message); Write-Host 'The credentials were saved; run this script again to replace them.' }

# ---- folder skeleton ----
$root = [string]$cfg.root
$parent = Split-Path -Parent $root
if (-not $parent -or -not (Test-Path -LiteralPath $parent)) { throw "The parent of the Finanzas folder does not exist: $parent" }
if (-not (Test-Path -LiteralPath $root)) { [void](New-Item -ItemType Directory -Path $root) }
New-P4Skeleton $root
Write-Host "Folder skeleton ready under: $root"
Write-Host 'Done. Next: run the steps in desktop\p4-task.md.'
