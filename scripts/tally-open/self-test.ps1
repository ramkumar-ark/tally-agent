#Requires -Version 5.1
# Offline self-test for the tally-open helpers. Needs no TallyPrime, no gateway
# and no real tally.ini: every fixture lives under the Windows temp folder.
# Run directly or through the WSL wrapper: ./open-tally.sh --self-test

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'TallyOpen.psm1') -Force -DisableNameChecking

$script:passed = 0
$script:failed = 0

function Assert-True {
    param($Condition, [string]$Name)
    if ($Condition) { $script:passed++ }
    else { $script:failed++; Write-Host "FAIL: $Name" }
}
function Assert-Equal {
    param($Actual, $Expected, [string]$Name)
    if ("$Actual" -eq "$Expected") { $script:passed++ }
    else { $script:failed++; Write-Host "FAIL: $Name (expected '$Expected', got '$Actual')" }
}
function Assert-Throws {
    param([scriptblock]$Block, [string]$Name)
    $threw = $false
    try { & $Block | Out-Null } catch { $threw = $true }
    if ($threw) { $script:passed++ }
    else { $script:failed++; Write-Host "FAIL: $Name (did not throw)" }
}

# --- Date parsing and range validation -------------------------------------
Assert-Equal (ConvertTo-TallyPeriodDate -Value '20250401') '20250401' 'parse yyyyMMdd'
Assert-Equal (ConvertTo-TallyPeriodDate -Value '2025-04-01') '20250401' 'parse yyyy-MM-dd'
Assert-Equal (ConvertTo-TallyPeriodDate -Value '01-04-2025') '20250401' 'parse dd-MM-yyyy'
Assert-Throws { ConvertTo-TallyPeriodDate -Value '2025-13-40' } 'reject invalid date'
Assert-Throws { ConvertTo-TallyPeriodDate -Value '' } 'reject empty date'

$range = Test-TallyPeriodRange -From '20250401' -To '20260331'
Assert-Equal $range.From '20250401' 'range from'
Assert-Equal $range.To '20260331' 'range to'
Assert-Throws { Test-TallyPeriodRange -From '20260331' -To '20250401' } 'reject reversed range'

# --- Company folder discovery and selection --------------------------------
$root = Join-Path $env:TEMP ("tally-open-selftest-" + $PID)
if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
New-Item -ItemType Directory -Path $root | Out-Null
try {
    Assert-Throws { Test-TallyDataPath -DataPath (Join-Path $root 'does-not-exist') } 'reject missing data folder'
    Assert-Equal (Test-TallyDataPath -DataPath $root) $root.TrimEnd('\', '/') 'resolve data folder'

    New-Item -ItemType Directory -Path (Join-Path $root '010007') | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $root 'abc') | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $root '900') | Out-Null

    $folders = @(Find-CompanyFolders -Root $root)
    Assert-Equal $folders.Count 2 'find company folders count'
    Assert-Equal $folders[0].Number '900' 'folder sorted numerically first'
    Assert-Equal $folders[1].Number '010007' 'folder sorted numerically second'

    $exact = Select-CompanyFolder -Folders $folders -CompanyNumber '010007'
    Assert-Equal $exact.Number '010007' 'select exact company number'
    $numeric = Select-CompanyFolder -Folders $folders -CompanyNumber '10007'
    Assert-Equal $numeric.Number '010007' 'select numeric-equivalent company number'
    Assert-Throws { Select-CompanyFolder -Folders $folders } 'refuse ambiguous folder set'
    Assert-Throws { Select-CompanyFolder -Folders $folders -CompanyNumber '42' } 'refuse unknown company number'
    $single = Select-CompanyFolder -Folders @($folders[1])
    Assert-Equal $single.Number '010007' 'select sole company folder'
    Assert-Throws { Select-CompanyFolder -Folders @() } 'refuse empty folder set'
    Assert-Throws { Select-CompanyFolder -Folders $null } 'refuse null folder set'

    $inUse = $true
    try { Assert-TallyNotRunning -Processes @() } catch { $inUse = $false }
    Assert-True $inUse 'allow when no Tally is running'
    $inUse = $true
    try { Assert-TallyNotRunning -Processes $null } catch { $inUse = $false }
    Assert-True $inUse 'allow when the process list is null (no matches)'
    Assert-Throws { Assert-TallyNotRunning -Processes @([pscustomobject]@{ Id = 123 }) } 'refuse when Tally is running'

    # --- tally.ini backup / restore on a fake file -------------------------
    $ini = Join-Path $root 'tally.ini'
    $orig = "Data=OLD`r`nServerPort=9000`r`n"
    [System.IO.File]::WriteAllText($ini, $orig)

    Assert-Equal (Get-TallyIniValue -Path $ini -Key 'Data') 'OLD' 'ini read existing key'
    Assert-True ($null -eq (Get-TallyIniValue -Path $ini -Key 'Missing')) 'ini missing key is null'

    $backup = Backup-TallyIni -Path $ini
    Assert-True (Test-Path -LiteralPath $backup) 'ini backup created'

    Set-TallyIniValue -Path $ini -Key 'Data' -Value 'NEW'
    Assert-Equal (Get-TallyIniValue -Path $ini -Key 'Data') 'NEW' 'ini replaces existing key'
    Set-TallyIniValue -Path $ini -Key 'NewKey' -Value 'V'
    Assert-Equal (Get-TallyIniValue -Path $ini -Key 'NewKey') 'V' 'ini appends missing key'
    Assert-Equal (Get-TallyIniValue -Path $ini -Key 'ServerPort') '9000' 'ini preserves other lines'

    Restore-TallyIni -Path $ini -BackupPath $backup
    Assert-Equal ([System.IO.File]::ReadAllText($ini)) $orig 'ini restored byte-equal'
    Assert-True (-not (Test-Path -LiteralPath $backup)) 'ini backup removed after restore'

    # --- Launch argument assembly ------------------------------------------
    $plain = @(New-TallyLaunchArguments -CompanyNumber '010007' -TdlPath 'C:\tmp\period-set.tdl' -From '20250401' -To '20260331')
    Assert-Equal $plain.Count 5 'launch arg count'
    Assert-Equal $plain[0] '/NOINILOAD' 'launch noiniload'
    Assert-Equal $plain[1] '/LOAD:010007' 'launch load'
    Assert-Equal $plain[2] '/TDL:C:\tmp\period-set.tdl' 'launch tdl'
    Assert-Equal $plain[3] '/SETVAR:PeriodFrom:20250401' 'launch from'
    Assert-Equal $plain[4] '/SETVAR:PeriodTo:20260331' 'launch to'

    $spaced = @(New-TallyLaunchArguments -CompanyNumber '7' -TdlPath 'C:\my tmp\period-set.tdl' -From '20250401' -To '20260331' -PreAction)
    Assert-Equal $spaced[2] '/TDL:"C:\my tmp\period-set.tdl"' 'launch quotes spaced tdl path'
    Assert-Equal $spaced[5] '/PREACTION:CALL:TallyOpenSetPeriod' 'launch preaction'
    $withPath = @(New-TallyLaunchArguments -CompanyNumber '010007' -TdlPath 'C:\tmp\period-set.tdl' -From '20250401' -To '20260331' -DataPath 'F:\CEE YESS AND CO\TALLY DATA\SJ INFRA\FY 25-26')
    Assert-Equal $withPath.Count 6 'launch arg count with data path'
    Assert-Equal $withPath[2] '/path:"F:\CEE YESS AND CO\TALLY DATA\SJ INFRA\FY 25-26"' 'launch quotes data path'
    Assert-Equal $withPath[3] '/TDL:C:\tmp\period-set.tdl' 'launch tdl follows data path'
    Assert-Throws { New-TallyLaunchArguments -CompanyNumber '' -TdlPath 'x' -From '20250401' -To '20260331' } 'refuse missing company number'
    Assert-Throws { New-TallyLaunchArguments -CompanyNumber '1' -TdlPath '' -From '20250401' -To '20260331' } 'refuse missing tdl path'
} finally {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host "SELFTEST_PASSED=$($script:passed) SELFTEST_FAILED=$($script:failed)"
if ($script:failed -gt 0) { exit 1 }
exit 0
