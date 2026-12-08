#Requires -Version 5.1
<#
.SYNOPSIS
  Open a TallyPrime company straight from its data folder and set its period.

.DESCRIPTION
  Deterministic (no LLM) companion to the tally-prime-company-session skill.
  It discovers the company folder, points TallyPrime at the data folder through
  a backed-up-and-restored tally.ini, launches it with /NOINILOAD and /LOAD,
  sets the period with a tiny TDL (keystrokes as fallback), signs the company
  in when credentials are supplied, then verifies the loaded company through the
  port-9000 gateway and the period on screen.

  Credentials are read only from the TALLY_USERNAME / TALLY_PASSWORD
  environment variables or an interactive secure prompt. They are never
  written to disk, logs, or screenshot file names.

.PARAMETER DataPath
  The company data folder, for example F:\CEE YESS AND CO\TALLY DATA\SJ INFRA\FY 25-26.

.PARAMETER From
  Period start, YYYYMMDD (20250401) or YYYY-MM-DD (2025-04-01).

.PARAMETER To
  Period end, same formats as -From.

.PARAMETER CompanyNumber
  The digit-named company folder. Optional when the data folder holds exactly one.

.PARAMETER CompanyName
  Expected company display name for gateway verification. Optional; without it
  the script only checks that some company loaded.

.EXAMPLE
  .\open-tally.ps1 -DataPath 'F:\CEE YESS AND CO\TALLY DATA\SJ INFRA\FY 25-26' -From 20250401 -To 20260331

.EXAMPLE
  $env:TALLY_USERNAME='admin'; $env:TALLY_PASSWORD='...'
  .\open-tally.ps1 -DataPath 'F:\...\FY 25-26' -From 20250401 -To 20260331 -CompanyName 'SJ Infra (FY 25-26)'
#>
param(
    [Parameter(Mandatory = $true)][string]$DataPath,
    [Parameter(Mandatory = $true)][string]$From,
    [Parameter(Mandatory = $true)][string]$To,
    [string]$CompanyNumber = '',
    [string]$CompanyName = '',
    [string]$TallyExe = '',
    [string]$TallyIni = '',
    [int]$Port = 9000,
    [int]$WindowTimeoutSec = 60,
    [int]$GatewayTimeoutSec = 60,
    [int]$LoginTimeoutSec = 30,
    [switch]$PromptForCredentials,
    [switch]$KeepIniBackup
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'TallyOpen.psm1') -Force -DisableNameChecking

function Write-Step {
    param([string]$Name)
    Write-Host "STEP=$Name"
}

$launched = $null
$backupPath = $null
$exitCode = 0
$screenshot = $null

try {
    $range = Test-TallyPeriodRange -From $From -To $To
    $dataDir = Test-TallyDataPath -DataPath $DataPath
    $exePath = Resolve-TallyExePath -ExePath $TallyExe
    $iniPath = Resolve-TallyIniPath -ExePath $exePath -IniPath $TallyIni
    $tdlPath = Join-Path $PSScriptRoot 'period-set.tdl'
    if (-not (Test-Path -LiteralPath $tdlPath -PathType Leaf)) {
        throw "The period TDL file is missing at '$tdlPath'."
    }

    Write-Step 'preflight'
    Assert-TallyNotRunning -Processes (Get-RunningTallyProcesses)
    $folders = @(Find-CompanyFolders -Root $dataDir)
    $company = Select-CompanyFolder -Folders $folders -CompanyNumber $CompanyNumber
    Write-Host "COMPANY_NUMBER=$($company.Number)"

    $username = [string]$env:TALLY_USERNAME
    $password = [string]$env:TALLY_PASSWORD
    if ($PromptForCredentials) {
        if ([string]::IsNullOrEmpty($username)) {
            $username = Read-Host 'Tally username'
        }
        if ([string]::IsNullOrEmpty($password)) {
            $secure = Read-Host 'Tally password' -AsSecureString
            $password = [System.Net.NetworkCredential]::new('', $secure).Password
        }
    }

    Write-Step 'backing up tally.ini'
    $backupPath = Backup-TallyIni -Path $iniPath
    Write-Host "INI_BACKUP=$backupPath"

    Write-Step 'pointing tally.ini at the data folder'
    Set-TallyIniValue -Path $iniPath -Key 'Data' -Value $dataDir

    Write-Step 'launching TallyPrime'
    $launchArgs = New-TallyLaunchArguments -CompanyNumber $company.Number -TdlPath $tdlPath -From $range.From -To $range.To -PreAction
    $launched = Start-TallyProcess -ExePath $exePath -Arguments $launchArgs
    Write-Host "PID=$($launched.Id)"

    Write-Step 'waiting for the TallyPrime window'
    Wait-TallyWindow -Process $launched -TimeoutSec $WindowTimeoutSec
    Write-Host "WINDOW=$($launched.MainWindowTitle)"

    $loadedWithoutLogin = $false
    $graceDeadline = (Get-Date).AddSeconds([Math]::Min($LoginTimeoutSec, 8))
    while ((Get-Date) -lt $graceDeadline) {
        try {
            if (Test-TallyCompanyLoaded -CompanyName $CompanyName -Port $Port -TimeoutSec 3) {
                $loadedWithoutLogin = $true
                break
            }
        } catch {}
        Start-Sleep -Milliseconds 500
    }

    if (-not $loadedWithoutLogin) {
        if ([string]::IsNullOrEmpty($username) -and [string]::IsNullOrEmpty($password)) {
            throw 'TallyPrime did not finish loading the company and no credentials were supplied. If the company is secured, set TALLY_USERNAME and TALLY_PASSWORD (or pass -PromptForCredentials).'
        }
        Write-Step 'signing the company in'
        Send-TallyLogin -Process $launched -Username $username -Password $password
    } else {
        Write-Host 'LOGIN=not-required'
    }
    $username = $null
    $password = $null

    Write-Step 'waiting for the XML gateway and the company'
    Wait-TallyGateway -Port $Port -TimeoutSec $GatewayTimeoutSec
    Wait-TallyCompanyLoaded -CompanyName $CompanyName -Port $Port -TimeoutSec $GatewayTimeoutSec

    Write-Step 'verifying the period'
    $verify = Test-TallyPeriodFromScreenshot -Process $launched -From $range.From -To $range.To
    if (-not $verify.Verified) {
        Write-Host "PERIOD_TDL_UNCONFIRMED=$($verify.Reason)"
        Write-Step 'setting the period by keystrokes'
        Set-TallyPeriodByKeys -Process $launched -From $range.From -To $range.To
        $verify = Test-TallyPeriodFromScreenshot -Process $launched -From $range.From -To $range.To
    }
    if (-not $verify.Verified) {
        $screenshot = $verify.Screenshot
        throw "Period verification failed: $($verify.Reason). Screenshot: $($verify.Screenshot)"
    }
    $screenshot = $verify.Screenshot
    Write-Host "PERIOD_VERIFIED=$($verify.Line.Trim())"
    Write-Host 'RESULT=ok'
} catch {
    $exitCode = 1
    Write-Host ("ERROR=" + $_.Exception.Message)
    if ($null -ne $launched -and -not $launched.HasExited) {
        try {
            $screenshot = Save-TallyScreenshot -Process $launched
            Write-Host "SCREENSHOT=$screenshot"
        } catch {
            Write-Host 'SCREENSHOT=unavailable'
        }
    }
} finally {
    if ($null -ne $backupPath) {
        try {
            Restore-TallyIni -Path $iniPath -BackupPath $backupPath -KeepBackup:$KeepIniBackup
            Write-Host 'INI_RESTORED=yes'
        } catch {
            Write-Host ("INI_RESTORE_FAILED=" + $_.Exception.Message)
            $exitCode = 1
        }
    }
    if ($exitCode -ne 0 -and $null -ne $launched -and -not $launched.HasExited) {
        try { Stop-Process -Id $launched.Id -Force } catch {}
    }
}

exit $exitCode
