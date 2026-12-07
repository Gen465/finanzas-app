# Unit tests for desktop/p4-lib.ps1 (Windows PowerShell 5.1, plain asserts). Exits non-zero on any failure.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\p4-lib.ps1')

$script:pass = 0; $script:fail = 0
function Assert-Eq { param($Actual, $Expected, [string]$Name)
    if ($Actual -ceq $Expected) { $script:pass++ } else { $script:fail++; Write-Host "FAIL: $Name`n   expected: [$Expected]`n   actual:   [$Actual]" -ForegroundColor Red } }
function Assert-True { param($Cond, [string]$Name) if ($Cond) { $script:pass++ } else { $script:fail++; Write-Host "FAIL: $Name" -ForegroundColor Red } }

$today = [datetime]'2026-12-07'
function D { param($o) $b = @{ id = 'x'; kind = 'receipt'; date = '2026-11-03'; label = 'Test Shop'; confidence = 'high' }; foreach ($k in $o.Keys) { $b[$k] = $o[$k] }; return [pscustomobject]$b }
function T { param($o, [string]$name = 'photo.jpg') return Resolve-P4Target (D $o) $name $today }

# ---- name cleaning ----
Assert-Eq (ConvertTo-P4Name "Caf$([char]0xE9) Luna & Co.x") "Caf$([char]0xE9) Luna & Co.x" 'keeps letters (accents), space, & and .'
Assert-Eq (ConvertTo-P4Name "O'Brien-Smith") "O'Brien-Smith" "keeps ' and -"
Assert-Eq (ConvertTo-P4Name 'Shop 12345 Madrid') 'Shop Madrid' 'digit run of 5 removed'
Assert-Eq (ConvertTo-P4Name 'Shop 1234 Madrid') 'Shop 1234 Madrid' 'digit run of 4 kept'
Assert-Eq (ConvertTo-P4Name 'Ref 12/34/567') 'Ref' 'digits joined across removed chars are one run'
Assert-Eq (ConvertTo-P4Name 'ES12 3456 7890') 'ES12 3456 7890' 'spaced groups of 4 stay (spec: only runs of 5+)'
Assert-Eq (ConvertTo-P4Name 'A/B\C:D*E?F"G<H>I|J') 'ABCDEFGHIJ' 'path characters removed'
Assert-Eq (ConvertTo-P4Name 'Total 45,90 EUR') 'Total 4590 EUR' 'comma removed (no amounts formatting); short digits stay'
Assert-Eq (ConvertTo-P4Name '  ..Shop..  ') 'Shop' 'trim spaces and dots'
Assert-Eq (ConvertTo-P4Name 'a..b') 'a.b' 'no ..'
Assert-Eq (ConvertTo-P4Name ('x' * 100)).Length 40 '40 character cap'
Assert-Eq (ConvertTo-P4Name (('abcd efgh ' * 10))) ((('abcd efgh ' * 10).Substring(0, 40)).Trim()) 'cap then trim'
Assert-Eq (ConvertTo-P4Name '') '' 'empty'
Assert-Eq (ConvertTo-P4Name '12345678') '' 'only digits -> empty'
Assert-Eq (ConvertTo-P4Name "tab`there`nnewline") 'tabherenewline' 'control chars removed'
Assert-Eq (ConvertTo-P4Name 'CON') 'CON file' 'reserved device name'
Assert-Eq (ConvertTo-P4FileName 'C:\x\y\bill..pdf') 'bill.pdf' 'file name: leaf only, no ..'
Assert-Eq (ConvertTo-P4FileName 'a<b>c.csv') 'abc.csv' 'file name: bad chars out'
Assert-Eq (Get-P4Ext 'Photo.JPG') '.jpg' 'ext lower-case'
Assert-Eq (Get-P4Ext 'noext') '' 'no ext'
Assert-Eq (Get-P4Mime '.tsv') 'text/plain' 'tsv uploads as text/plain'
Assert-Eq (Get-P4Mime '.csv') 'text/csv' 'csv mime'
Assert-Eq (Get-P4Mime '.xls') 'application/vnd.ms-excel' 'xls mime'

# ---- relative path safety ----
Assert-True (Test-P4SafeRelPath 'Receipts/2026/11/x.jpg') 'ok path'
Assert-True (-not (Test-P4SafeRelPath 'OneMoneyApp/x.csv')) 'OneMoneyApp refused'
Assert-True (-not (Test-P4SafeRelPath 'onemoneyapp/sub/x.csv')) 'OneMoneyApp refused (case)'
Assert-True (-not (Test-P4SafeRelPath 'Receipts/../OneMoneyApp/x')) '.. refused'
Assert-True (-not (Test-P4SafeRelPath '/abs/x')) 'absolute refused'
Assert-True (-not (Test-P4SafeRelPath 'C:/x')) 'drive refused'
Assert-True (-not (Test-P4SafeRelPath 'a\b')) 'backslash refused'
Assert-True (-not (Test-P4SafeRelPath 'a//b')) 'empty segment refused'
Assert-True (Test-P4SafeRelPath 'Documents/OneMoneyApp notes/2026/x.pdf') 'OneMoneyApp only matters as the first segment'

# ---- validation -> _Unsorted ----
$ok = T @{}
Assert-True (-not $ok.Unsorted) 'valid receipt is sorted'
foreach ($c in @(
    @{ n = 'low confidence'; o = @{ confidence = 'low' }; r = 'low-confidence' },
    @{ n = 'missing confidence'; o = @{ confidence = '' }; r = 'low-confidence' },
    @{ n = 'unknown kind'; o = @{ kind = 'invoice' }; r = 'unknown-kind' },
    @{ n = 'document without topic'; o = @{ kind = 'document'; topic = '' }; r = 'unknown-topic' },
    @{ n = 'document unknown topic'; o = @{ kind = 'document'; topic = 'Hobbies' }; r = 'unknown-topic' },
    @{ n = 'missing date'; o = @{ date = '' }; r = 'bad-date' },
    @{ n = 'garbage date'; o = @{ date = '03/11/2026' }; r = 'bad-date' },
    @{ n = 'impossible date'; o = @{ date = '2026-02-31' }; r = 'bad-date' },
    @{ n = 'future date'; o = @{ date = '2026-12-08' }; r = 'future-date' },
    @{ n = 'pre-2000 date'; o = @{ date = '1999-12-31' }; r = 'old-date' },
    @{ n = 'empty label'; o = @{ label = '' }; r = 'empty-label' },
    @{ n = 'label only digits'; o = @{ label = '1234567890' }; r = 'empty-label' },
    @{ n = 'date_to before date'; o = @{ kind = 'investment'; date_to = '2026-10-01' }; r = 'date-to-before-date' },
    @{ n = 'date_to in the future'; o = @{ kind = 'investment'; date_to = '2027-01-01' }; r = 'future-date' },
    @{ n = 'odd period (6 months)'; o = @{ kind = 'investment'; date = '2026-01-01'; date_to = '2026-06-30' }; r = 'odd-period' }
  )) {
    $t = T $c.o 'My Own Name.pdf'
    Assert-True $t.Unsorted "unsorted: $($c.n)"
    Assert-Eq $t.Reason $c.r "reason: $($c.n)"
    Assert-Eq $t.RelPath '_Inbox/_Unsorted/My Own Name.pdf' "name kept: $($c.n)"
}
Assert-True (-not (T @{ kind = 'document'; topic = 'payslips' } 'a.pdf').Unsorted) 'topic case-insensitive'
Assert-Eq (Resolve-P4Target $null 'a.pdf' $today).Reason 'no-decision' 'no decision'
Assert-Eq (Resolve-P4Target (D @{ date = '2026-12-07' }) 'a.pdf' $today).Unsorted $false 'today is fine'

# ---- paths per kind ----
Assert-Eq (T @{} 'IMG.JPG').RelPath 'Receipts/2026/11/2026-11-03 Receipt - Test Shop.jpg' 'receipt'
Assert-Eq (T @{ kind = 'screenshot'; label = 'Cafe Sol' } 'a.png').RelPath 'Receipts/2026/11/2026-11-03 Screenshot - Cafe Sol.png' 'screenshot'
Assert-Eq (T @{ kind = 'card_pdf'; label = 'Gold Card 1234'; date = '2026-10-31' } 'a.pdf').RelPath 'Card statements/Gold Card 1234/2026/2026-10 Gold Card 1234.pdf' 'card statement'
Assert-Eq (T @{ kind = 'document'; topic = 'Payslips'; date = '2026-09-30'; label = 'Payslip' } 'a.pdf').RelPath 'Documents/Payslips/2026/2026-09 Payslip.pdf' 'payslip'
foreach ($tp in 'Tax', 'House', 'Insurance', 'Other') {
    Assert-Eq (T @{ kind = 'document'; topic = $tp; date = '2026-09-30'; label = 'Letter' } 'a.pdf').RelPath "Documents/$tp/2026/2026-09 Letter.pdf" "document $tp"
}
Assert-Eq (T @{ kind = 'investment'; label = 'Acme Invest'; date = '2026-10-31' } 'a.pdf').RelPath 'Investment statements/Acme Invest/2026/2026-10 Acme Invest monthly report.pdf' 'investment monthly'
Assert-Eq (T @{ kind = 'investment'; label = 'Acme Invest'; date = '2026-07-01'; date_to = '2026-09-30' } 'a.pdf').RelPath 'Investment statements/Acme Invest/2026/2026-07 to 2026-09 Acme Invest quarterly statement.pdf' 'investment quarterly'
Assert-Eq (T @{ kind = 'investment'; label = 'Acme Invest'; date = '2025-11-01'; date_to = '2026-01-31' } 'a.pdf').RelPath 'Investment statements/Acme Invest/2026/2025-11 to 2026-01 Acme Invest quarterly statement.pdf' 'quarterly across two years -> last year'
Assert-Eq (T @{ kind = 'investment'; label = 'Acme Invest'; date = '2025-01-01'; date_to = '2025-12-31' } 'a.pdf').RelPath 'Investment statements/Acme Invest/2025/2025-12 Acme Invest annual statement.pdf' 'investment annual'
Assert-Eq (T @{ kind = 'investment'; label = 'Acme'; date = '2026-10-01'; date_to = '2026-10-31' } 'a.pdf').RelPath 'Investment statements/Acme/2026/2026-10 Acme monthly report.pdf' 'same-month range is monthly'
Assert-Eq (T @{ kind = 'document'; topic = 'Tax'; label = 'Return'; date = '2025-12-01'; date_to = '2026-03-31' } 'a.pdf').RelPath 'Documents/Tax/2026/2026-03 Return.pdf' 'two years -> last year folder'
Assert-Eq (T @{ label = 'Shop 123456 Madrid' } 'a.jpg').RelPath 'Receipts/2026/11/2026-11-03 Receipt - Shop Madrid.jpg' 'long digits stripped from path'
Assert-Eq (T @{ label = 'Shop' } 'noext').RelPath 'Receipts/2026/11/2026-11-03 Receipt - Shop' 'no extension kept as none'
Assert-Eq (T @{ label = 'Shop' } 'a.jpg').DocDate '2026-11-03' 'doc_date'
Assert-Eq (T @{ kind = 'investment'; date = '2025-01-01'; date_to = '2025-12-31' } 'a.pdf').DocDate '2025-12-31' 'doc_date = last date'

# nothing under OneMoneyApp, nothing with '..': even a hostile label
foreach ($lbl in 'OneMoneyApp', '../../OneMoneyApp/x', '..\..\x', 'a/../b', '....') {
    foreach ($k in 'receipt', 'screenshot', 'card_pdf', 'investment', 'document') {
        $t = T @{ kind = $k; topic = 'Other'; label = $lbl } 'a.pdf'
        Assert-True (-not $t.RelPath.Contains('..')) "no .. ($k, $lbl)"
        Assert-True (-not ($t.RelPath -match '^(?i)OneMoneyApp(/|$)')) "not under OneMoneyApp ($k, $lbl)"
        Assert-True (Test-P4SafeRelPath $t.RelPath) "safe path ($k, $lbl)"
    }
}
$hostile = T @{ confidence = 'low' } '..\..\OneMoneyApp\evil.csv'
Assert-Eq $hostile.RelPath '_Inbox/_Unsorted/evil.csv' 'hostile original name -> leaf only'

# ---- bank paths ----
$one = @(@{ label = 'Current'; from = '2026-10-01'; to = '2026-10-31' })
Assert-Eq (Get-P4BankPath $one '.csv' $today) 'Bank statements/Current/2026/2026-10 Current.csv' 'bank one account one month'
$span = @(@{ label = 'Current'; from = '2026-08-01'; to = '2026-10-31' })
Assert-Eq (Get-P4BankPath $span '.csv' $today) 'Bank statements/Current/2026/2026-08 to 2026-10 Current.csv' 'bank several months'
$cross = @(@{ label = 'Current'; from = '2025-11-01'; to = '2026-01-31' })
Assert-Eq (Get-P4BankPath $cross '.csv' $today) 'Bank statements/Current/2026/2025-11 to 2026-01 Current.csv' 'bank spanning two years -> last year'
$two = @(@{ label = 'Current'; from = '2026-10-01'; to = '2026-10-31' }, @{ label = 'Savings'; from = '2026-10-01'; to = '2026-10-31' })
Assert-Eq (Get-P4BankPath $two '.csv' $today) 'Bank statements/Several accounts/2026/2026-10 Current + Savings.csv' 'several accounts'
$dupl = @(@{ label = 'Current'; from = '2026-09-01'; to = '2026-09-30' }, @{ label = 'current'; from = '2026-10-01'; to = '2026-10-31' })
Assert-Eq (Get-P4BankPath $dupl '.csv' $today) 'Bank statements/Current/2026/2026-09 to 2026-10 Current.csv' 'same account twice is one account'
Assert-Eq (Get-P4BankPath @() '.csv' $today) $null 'no statements -> cannot name'
Assert-Eq (Get-P4BankPath @(@{ label = ''; from = '2026-10-01'; to = '2026-10-31' }) '.csv' $today) $null 'empty label -> cannot name'
Assert-Eq (Get-P4BankPath @(@{ label = 'X'; from = '2026-10-01'; to = '2027-10-31' }) '.csv' $today) $null 'future period -> cannot name'
Assert-Eq (Get-P4BankPath @(@{ label = 'Acct 123456789'; from = '2026-10-01'; to = '2026-10-31' }) '.xls' $today) 'Bank statements/Acct/2026/2026-10 Acct.xls' 'long digits stripped in account label'
Assert-Eq (Get-P4BankPath @(@{ label = '../OneMoneyApp'; from = '2026-10-01'; to = '2026-10-31' }) '.csv' $today) 'Bank statements/OneMoneyApp/2026/2026-10 OneMoneyApp.csv' 'bank label cannot climb out'

# ---- collisions ----
$root = Join-Path $env:TEMP ('p4lib-' + [guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path (Join-Path $root 'Receipts\2026\11') -Force)
$taken = @{}
$rel = 'Receipts/2026/11/2026-11-03 Receipt - Test Shop.jpg'
Assert-Eq (Get-P4FreePath $root $rel $taken) $rel 'free name stays'
Assert-Eq (Get-P4FreePath $root $rel $taken) 'Receipts/2026/11/2026-11-03 Receipt - Test Shop (2).jpg' 'planned twice -> (2)'
Assert-Eq (Get-P4FreePath $root $rel $taken) 'Receipts/2026/11/2026-11-03 Receipt - Test Shop (3).jpg' 'third -> (3)'
Set-Content -LiteralPath (Join-Path $root 'Receipts\2026\11\2026-11-03 Receipt - Other.jpg') -Value 'x'
Assert-Eq (Get-P4FreePath $root 'Receipts/2026/11/2026-11-03 Receipt - Other.jpg' @{}) 'Receipts/2026/11/2026-11-03 Receipt - Other (2).jpg' 'on disk -> (2)'
Assert-Eq (Get-P4FreePath $root 'Receipts/2026/11/2026-11-03 RECEIPT - OTHER.jpg' @{}) 'Receipts/2026/11/2026-11-03 RECEIPT - OTHER (2).jpg' 'case-insensitive disk'

# ---- buckets, skeleton, hash, copy, json ----
Assert-Eq (Get-P4Bucket 'Documents/Tax/2026/x.pdf') 'Documents/Tax' 'bucket documents'
Assert-Eq (Get-P4Bucket '_Inbox/_Unsorted/x.pdf') '_Inbox/_Unsorted' 'bucket unsorted'
Assert-Eq (Get-P4Bucket 'Receipts/2026/11/x.jpg') 'Receipts' 'bucket receipts'
New-P4Skeleton $root
foreach ($d in 'Receipts', '_Inbox\_Unsorted', '_Inbox\_Importing', 'Documents\Tax', 'Investment statements', 'Card statements', 'Bank statements') {
    Assert-True (Test-Path -LiteralPath (Join-Path $root $d)) "skeleton $d"
}
Assert-True (-not (Test-Path -LiteralPath (Join-Path $root 'OneMoneyApp'))) 'skeleton never creates OneMoneyApp'
$a = Join-Path $root 'a.bin'; [IO.File]::WriteAllBytes($a, [byte[]](1, 2, 3))
$sha = Get-P4Sha256 $a
Assert-Eq $sha '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81' 'sha256 of 01 02 03'
$b = Join-Path $root 'sub\b.bin'
Copy-P4Verified $a $b $sha
Assert-True (Test-Path -LiteralPath $b) 'verified copy exists'
$threw = $false; try { Copy-P4Verified $a $b $sha } catch { $threw = $true }
Assert-True $threw 'copy never overwrites'
$c = Join-Path $root 'c.bin'; $threw = $false
try { Copy-P4Verified $a $c ('0' * 64) } catch { $threw = $true }
Assert-True ($threw -and -not (Test-Path -LiteralPath $c)) 'bad sha -> throws and removes the copy'
Write-P4Json (Join-Path $root 'one.json') @([ordered]@{ id = '1' })
Assert-Eq (@(Read-P4Json (Join-Path $root 'one.json'))).Count 1 'json one-element array round-trips'
Write-P4Json (Join-Path $root 'zero.json') @()
Assert-Eq (@(Read-P4Json (Join-Path $root 'zero.json'))).Count 0 'json empty array'
Assert-Eq (@(Read-P4Json (Join-Path $root 'nope.json'))).Count 0 'json missing file'
$fi = Get-Item -LiteralPath $a
Assert-True (Test-P4IgnoredDrop $fi 3600) 'fresh file ignored by age'
Assert-True (-not (Test-P4IgnoredDrop $fi 0)) 'old enough file taken'
$u = Join-Path $root '_x.md'; $v = Join-Path $root 'a_b.pdf'; Set-Content -LiteralPath $u -Value 'n'; Set-Content -LiteralPath $v -Value 'n'
Assert-True (Test-P4IgnoredDrop (Get-Item -LiteralPath $u) 0) 'file starting with _ is ignored'
Assert-True (-not (Test-P4IgnoredDrop (Get-Item -LiteralPath $v) 0)) 'a_b.pdf is not ignored'
Assert-True (Test-P4PathUnder (Join-Path $root 'sub\b.bin') $root) 'path under'
Assert-True (-not (Test-P4PathUnder ($root + 'x\a') $root)) 'sibling prefix is not under'

Remove-Item -LiteralPath $root -Recurse -Force
Write-Host ("p4-lib tests: {0} passed, {1} failed" -f $script:pass, $script:fail)
if ($script:fail -gt 0) { exit 1 }
exit 0
