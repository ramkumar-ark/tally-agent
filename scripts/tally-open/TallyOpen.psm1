#Requires -Version 5.1
# Reusable primitives for opening a TallyPrime company from its data folder.
#
# Everything that is not specific to "open one company" lives here so a future
# restore-backup action and an open-restored-backup action can reuse the same
# preflight, tally.ini backup/restore, launch, login, readiness and gateway
# verification steps without rewriting them.

Set-StrictMode -Version 2.0

function Get-TallyDefaultExePath {
    return 'C:\Program Files\TallyPrime\tally.exe'
}

function Resolve-TallyExePath {
    param([string]$ExePath = '')
    if ([string]::IsNullOrWhiteSpace($ExePath)) { $ExePath = Get-TallyDefaultExePath }
    if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) {
        throw "TallyPrime executable not found at '$ExePath'. Pass -TallyExe with the full path to tally.exe."
    }
    return (Resolve-Path -LiteralPath $ExePath).Path
}

function Resolve-TallyIniPath {
    param([string]$ExePath, [string]$IniPath = '')
    if (-not [string]::IsNullOrWhiteSpace($IniPath)) {
        if (-not (Test-Path -LiteralPath $IniPath -PathType Leaf)) {
            throw "tally.ini not found at '$IniPath'."
        }
        return (Resolve-Path -LiteralPath $IniPath).Path
    }
    $dir = Split-Path -Parent $ExePath
    $candidate = Join-Path $dir 'tally.ini'
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        throw "tally.ini not found next to TallyPrime at '$candidate'. Pass -TallyIni."
    }
    return $candidate
}

function ConvertTo-TallyPeriodDate {
    param([string]$Value, [string]$Name = 'date')
    if ([string]::IsNullOrWhiteSpace($Value)) {
        throw "The $Name is empty; pass a date as YYYYMMDD (for example 20250401)."
    }
    $v = $Value.Trim()
    $formats = [string[]]@('yyyyMMdd', 'yyyy-MM-dd', 'dd-MM-yyyy', 'dd/MM/yyyy')
    $dt = [datetime]::MinValue
    $ok = [datetime]::TryParseExact(
        $v,
        $formats,
        [System.Globalization.CultureInfo]::InvariantCulture,
        [System.Globalization.DateTimeStyles]::None,
        [ref]$dt)
    if (-not $ok) {
        throw "The $Name '$Value' is not a valid date; use YYYYMMDD (for example 20250401) or YYYY-MM-DD."
    }
    return $dt.ToString('yyyyMMdd', [System.Globalization.CultureInfo]::InvariantCulture)
}

function Test-TallyPeriodRange {
    param([string]$From, [string]$To)
    $f = ConvertTo-TallyPeriodDate -Value $From -Name 'period from'
    $t = ConvertTo-TallyPeriodDate -Value $To -Name 'period to'
    if ([int]$t -lt [int]$f) {
        throw "The period end ($To) is before the period start ($From)."
    }
    return [pscustomobject]@{ From = $f; To = $t }
}

function Test-TallyDataPath {
    param([string]$DataPath)
    if ([string]::IsNullOrWhiteSpace($DataPath)) {
        throw 'The data folder is empty; pass -DataPath (for example F:\CEE YESS AND CO\TALLY DATA\SJ INFRA\FY 25-26).'
    }
    if (-not (Test-Path -LiteralPath $DataPath -PathType Container)) {
        throw "The data folder '$DataPath' does not exist."
    }
    $full = (Resolve-Path -LiteralPath $DataPath).Path
    return $full.TrimEnd('\', '/')
}

function Find-CompanyFolders {
    param([string]$Root)
    $found = @(Get-ChildItem -LiteralPath $Root -Directory -ErrorAction Stop |
        Where-Object { $_.Name -match '^\d+$' } |
        Sort-Object { [long]$_.Name } |
        ForEach-Object { [pscustomobject]@{ Number = $_.Name; Path = $_.FullName } })
    return $found
}

function Select-CompanyFolder {
    param([object[]]$Folders, [string]$CompanyNumber = '')
    if ($null -eq $Folders) { $list = @() } else { $list = @($Folders) }
    if (-not [string]::IsNullOrWhiteSpace($CompanyNumber)) {
        $exact = @($list | Where-Object { $_.Number -eq $CompanyNumber })
        if ($exact.Count -eq 1) { return $exact[0] }
        $target = 0L
        $parsed = [long]::TryParse($CompanyNumber, [ref]$target)
        if ($parsed) {
            $numeric = @($list | Where-Object {
                $n = 0L
                if ([long]::TryParse([string]$_.Number, [ref]$n)) { $n -eq $target } else { $false }
            })
            if ($numeric.Count -eq 1) { return $numeric[0] }
        }
        $seen = (@($list | ForEach-Object { $_.Number }) -join ', ')
        throw "No company folder numbered '$CompanyNumber' exists under the data folder. Found: $seen"
    }
    if ($list.Count -eq 0) {
        throw 'No digit-named company folder was found under the data folder. Is this the right Tally data folder?'
    }
    if ($list.Count -gt 1) {
        $seen = (@($list | ForEach-Object { $_.Number }) -join ', ')
        throw "Several company folders exist under the data folder ($seen). Pass -CompanyNumber to choose one."
    }
    return $list[0]
}

function Get-RunningTallyProcesses {
    return @(Get-Process -Name tally -ErrorAction SilentlyContinue)
}

function Assert-TallyNotRunning {
    param([object[]]$Processes)
    if ($null -eq $Processes) { return }
    $list = @($Processes)
    if ($list.Count -gt 0) {
        $ids = (@($list | ForEach-Object { "PID $($_.Id)" }) -join ', ')
        throw "TallyPrime is already running ($ids). Close it before running this script; the script will not touch a Tally instance it did not launch."
    }
}

function Get-TallyIniValue {
    param([string]$Path, [string]$Key)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "tally.ini not found at '$Path'."
    }
    $rx = '^\s*' + [regex]::Escape($Key) + '\s*=(.*)$'
    foreach ($line in (Get-Content -LiteralPath $Path)) {
        if ($line -match $rx) { return $Matches[1].Trim() }
    }
    return $null
}

function Set-TallyIniValue {
    param([string]$Path, [string]$Key, [string]$Value)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "tally.ini not found at '$Path'."
    }
    $raw = [System.IO.File]::ReadAllText($Path)
    $nl = "`r`n"
    if ($raw -notmatch "`r`n" -and $raw -match "`n") { $nl = "`n" }
    $lines = @($raw -split "`r?`n")
    while ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') {
        $lines = @($lines[0..($lines.Count - 2)])
    }
    $rx = '^\s*' + [regex]::Escape($Key) + '\s*='
    $replaced = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match $rx) {
            $lines[$i] = "$Key=$Value"
            $replaced = $true
            break
        }
    }
    if (-not $replaced) { $lines = @($lines + "$Key=$Value") }
    $text = ($lines -join $nl) + $nl
    [System.IO.File]::WriteAllText($Path, $text, (New-Object System.Text.UTF8Encoding($false)))
}

function Backup-TallyIni {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "tally.ini not found at '$Path'."
    }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backup = "$Path.bak-$stamp"
    Copy-Item -LiteralPath $Path -Destination $backup -Force
    return $backup
}

function Restore-TallyIni {
    param([string]$Path, [string]$BackupPath, [switch]$KeepBackup)
    if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
        throw "tally.ini backup not found at '$BackupPath'."
    }
    Copy-Item -LiteralPath $BackupPath -Destination $Path -Force
    if (-not $KeepBackup) {
        Remove-Item -LiteralPath $BackupPath -Force
    }
}

function New-TallyLaunchArguments {
    param(
        [string]$CompanyNumber,
        [string]$TdlPath,
        [string]$From,
        [string]$To,
        [string]$DataPath = '',
        [switch]$PreAction
    )
    if ([string]::IsNullOrWhiteSpace($CompanyNumber)) {
        throw 'A company number is required for /LOAD.'
    }
    if ([string]::IsNullOrWhiteSpace($TdlPath)) {
        throw 'A TDL path is required.'
    }
    if ($TdlPath -match '\s') {
        $tdlArg = '/TDL:"' + $TdlPath + '"'
    } else {
        $tdlArg = "/TDL:$TdlPath"
    }
    $built = @(
        '/NOINILOAD',
        "/LOAD:$CompanyNumber"
    )
    if (-not [string]::IsNullOrWhiteSpace($DataPath)) {
        $built += ('/path:"' + $DataPath + '"')
    }
    $built += @(
        $tdlArg,
        "/SETVAR:PeriodFrom:$From",
        "/SETVAR:PeriodTo:$To"
    )
    if ($PreAction) { $built += '/PREACTION:CALL:TallyOpenSetPeriod' }
    return $built
}

function Start-TallyProcess {
    param([string]$ExePath, [string[]]$Arguments)
    $workDir = Split-Path -Parent $ExePath
    $p = Start-Process -FilePath $ExePath -WorkingDirectory $workDir -ArgumentList @($Arguments) -PassThru
    return $p
}

function Wait-TallyWindow {
    param([System.Diagnostics.Process]$Process, [int]$TimeoutSec = 60)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        try { $Process.Refresh() } catch {}
        if ($Process.HasExited) {
            throw "TallyPrime exited before its window appeared (exit code $($Process.ExitCode))."
        }
        if ($Process.MainWindowHandle -ne [IntPtr]::Zero) { return }
        Start-Sleep -Milliseconds 500
    }
    throw "TallyPrime's window did not appear within $TimeoutSec seconds."
}

function Invoke-TallyGateway {
    param([string]$Xml, [int]$Port = 9000, [int]$TimeoutSec = 15)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Xml)
    $req = [System.Net.WebRequest]::Create("http://127.0.0.1:$Port")
    $req.Method = 'POST'
    $req.ContentType = 'text/xml;charset=utf-8'
    $req.Timeout = $TimeoutSec * 1000
    $req.ReadWriteTimeout = $TimeoutSec * 1000
    $req.ContentLength = $bytes.Length
    $stream = $req.GetRequestStream()
    try {
        $stream.Write($bytes, 0, $bytes.Length)
    } finally {
        $stream.Close()
    }
    $resp = $req.GetResponse()
    try {
        $reader = New-Object System.IO.StreamReader($resp.GetResponseStream())
        try { return $reader.ReadToEnd() } finally { $reader.Close() }
    } finally {
        $resp.Close()
    }
}

function Wait-TallyGateway {
    param([int]$Port = 9000, [int]$TimeoutSec = 60)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        $client = New-Object System.Net.Sockets.TcpClient
        try {
            $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
            if ($iar.AsyncWaitHandle.WaitOne(1000)) {
                $client.EndConnect($iar)
                $client.Close()
                return
            }
        } catch {
        } finally {
            try { $client.Close() } catch {}
        }
        Start-Sleep -Milliseconds 500
    }
    throw "Tally's XML gateway on port $Port did not become reachable within $TimeoutSec seconds."
}

function Get-TallyCompaniesXml {
    param([int]$Port = 9000, [int]$TimeoutSec = 15)
    $xml = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>CompaniesColl</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="CompaniesColl" ISMODIFY="No"><TYPE>Company</TYPE><FETCH>Name,Guid,BooksStartingFrom</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
    return Invoke-TallyGateway -Xml $xml -Port $Port -TimeoutSec $TimeoutSec
}

function Get-TallyLoadedCompanyNames {
    param([string]$Xml)
    $names = @()
    $rx = [regex]'<COMPANY\b[^>]*\bNAME="([^"]*)"'
    foreach ($m in $rx.Matches($Xml)) {
        $n = [System.Net.WebUtility]::HtmlDecode($m.Groups[1].Value)
        if (-not [string]::IsNullOrWhiteSpace($n)) { $names += $n }
    }
    return $names
}

function Test-TallyCompanyLoaded {
    param([string]$CompanyName = '', [int]$Port = 9000, [int]$TimeoutSec = 15)
    $xml = Get-TallyCompaniesXml -Port $Port -TimeoutSec $TimeoutSec
    $names = @(Get-TallyLoadedCompanyNames -Xml $xml)
    if ($names.Count -eq 0) { return $false }
    if ([string]::IsNullOrWhiteSpace($CompanyName)) { return $true }
    foreach ($n in $names) {
        if ($n.IndexOf($CompanyName, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
    }
    return $false
}

function Wait-TallyCompanyLoaded {
    param([string]$CompanyName = '', [int]$Port = 9000, [int]$TimeoutSec = 60)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            if (Test-TallyCompanyLoaded -CompanyName $CompanyName -Port $Port -TimeoutSec 5) { return }
        } catch {}
        Start-Sleep -Milliseconds 500
    }
    $want = if ([string]::IsNullOrWhiteSpace($CompanyName)) { 'any company' } else { "'$CompanyName'" }
    throw "Tally did not report $want loaded through the gateway on port $Port within $TimeoutSec seconds."
}

# --- Window focus and keystrokes -------------------------------------------

if (-not ('TallyOpen.Win32' -as [type])) {
    Add-Type -Namespace TallyOpen -Name Win32 -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool SetForegroundWindow(System.IntPtr hWnd);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool ShowWindow(System.IntPtr hWnd, int nCmdShow);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool IsIconic(System.IntPtr hWnd);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool GetWindowRect(System.IntPtr hWnd, out RECT lpRect);
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
'@ -ErrorAction SilentlyContinue
}

function Focus-TallyWindow {
    param([System.Diagnostics.Process]$Process)
    $h = $Process.MainWindowHandle
    if ($h -eq [IntPtr]::Zero) { throw 'TallyPrime has no window to focus.' }
    if ([TallyOpen.Win32]::IsIconic($h)) { [void][TallyOpen.Win32]::ShowWindow($h, 9) }
    [void][TallyOpen.Win32]::SetForegroundWindow($h)
    Start-Sleep -Milliseconds 300
}

function ConvertTo-SendKeysText {
    param([string]$Text)
    if ($null -eq $Text) { return '' }
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $Text.ToCharArray()) {
        if ('+^%~(){}[]'.IndexOf($ch) -ge 0) {
            [void]$sb.Append('{').Append($ch).Append('}')
        } else {
            [void]$sb.Append($ch)
        }
    }
    return $sb.ToString()
}

function Send-TallyKeys {
    param([string]$Keys)
    [System.Windows.Forms.SendKeys]::SendWait($Keys)
}

function Send-TallyLogin {
    param(
        [System.Diagnostics.Process]$Process,
        [string]$Username = '',
        [string]$Password = '',
        [int]$SettleMs = 1500
    )
    Add-Type -AssemblyName System.Windows.Forms
    Focus-TallyWindow -Process $Process
    Send-TallyKeys -Keys ((ConvertTo-SendKeysText -Text $Username) + '{ENTER}')
    Start-Sleep -Milliseconds 1200
    Send-TallyKeys -Keys ((ConvertTo-SendKeysText -Text $Password) + '{ENTER}')
    Start-Sleep -Milliseconds $SettleMs
}

function Set-TallyPeriodByKeys {
    param(
        [System.Diagnostics.Process]$Process,
        [string]$From,
        [string]$To
    )
    Add-Type -AssemblyName System.Windows.Forms
    $fromText = ([datetime]::ParseExact($From, 'yyyyMMdd', [System.Globalization.CultureInfo]::InvariantCulture)).ToString('dd-MM-yy')
    $toText = ([datetime]::ParseExact($To, 'yyyyMMdd', [System.Globalization.CultureInfo]::InvariantCulture)).ToString('dd-MM-yy')
    Focus-TallyWindow -Process $Process
    Send-TallyKeys -Keys '%{F2}'
    Start-Sleep -Milliseconds 500
    Send-TallyKeys -Keys ((ConvertTo-SendKeysText -Text $fromText) + '{ENTER}')
    Start-Sleep -Milliseconds 300
    Send-TallyKeys -Keys ((ConvertTo-SendKeysText -Text $toText) + '{ENTER}')
    Start-Sleep -Milliseconds 800
}

# --- Screenshot and OCR (verification aid, never names a secret) -----------

function Save-TallyScreenshot {
    param([System.Diagnostics.Process]$Process, [string]$Path = '')
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    if ([string]::IsNullOrWhiteSpace($Path)) {
        $dir = Join-Path $env:TEMP 'tally-open'
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $Path = Join-Path $dir ("tally-{0}.png" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
    }
    $proc = $Process
    $proc.Refresh()
    $h = $proc.MainWindowHandle
    $rect = New-Object 'TallyOpen.Win32+RECT'
    [void][TallyOpen.Win32]::GetWindowRect($h, [ref]$rect)
    $w = $rect.Right - $rect.Left
    $ht = $rect.Bottom - $rect.Top
    if ($w -le 0 -or $ht -le 0) { throw 'Could not measure the TallyPrime window for a screenshot.' }
    $bmp = New-Object System.Drawing.Bitmap($w, $ht)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bmp.Size)
    $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $bmp.Dispose()
    return $Path
}

function Get-OcrText {
    param([string]$ImagePath)
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]

    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]

    function Await($op, [Type]$type) {
        $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
        $t.Wait(-1) | Out-Null
        return $t.Result
    }

    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -eq $engine) { throw 'Windows OCR engine is not available on this machine.' }
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    return $result.Text
}

function Get-NormalizedOcrLine {
    param([string]$Text, [string]$Label)
    if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
    $lines = $Text -split "`r?`n"
    foreach ($line in $lines) {
        if ($line -match [regex]::Escape($Label)) { return $line }
    }
    return $null
}

function ConvertTo-OcrNormalized {
    param([string]$Text)
    if ($null -eq $Text) { return '' }
    $t = $Text.ToLowerInvariant()
    $t = $t -replace '[il|]', '1'
    $t = $t -replace 'o', '0'
    $t = $t -replace '\s+', ''
    return $t
}

function Get-TallyExpectedPeriodTokens {
    param([string]$From, [string]$To)
    $fmt = { param($d) ([datetime]::ParseExact($d, 'yyyyMMdd', [System.Globalization.CultureInfo]::InvariantCulture)).ToString('MMM-yy', [System.Globalization.CultureInfo]::InvariantCulture).ToLowerInvariant() }
    return @((& $fmt $From), (& $fmt $To))
}

function Test-TallyStartupWarning {
    param([System.Diagnostics.Process]$Process)
    Focus-TallyWindow -Process $Process
    $img = Save-TallyScreenshot -Process $Process
    $text = Get-OcrText -ImagePath $img
    if ([string]::IsNullOrEmpty($text)) { return $false }
    return [bool]($text -match 'TDLs that have errors' -or $text -match 'Press any key to continue')
}

function Test-TallyPeriodFromScreenshot {
    param([System.Diagnostics.Process]$Process, [string]$From, [string]$To)
    Focus-TallyWindow -Process $Process
    $img = Save-TallyScreenshot -Process $Process
    $text = Get-OcrText -ImagePath $img
    $line = Get-NormalizedOcrLine -Text $text -Label 'CURRENT PERIOD'
    if ($null -eq $line) {
        return [pscustomobject]@{ Verified = $false; Screenshot = $img; Line = $null; Reason = 'the CURRENT PERIOD line was not found in the screenshot' }
    }
    $norm = ConvertTo-OcrNormalized -Text $line
    $tokens = @(Get-TallyExpectedPeriodTokens -From $From -To $To)
    $missing = @($tokens | Where-Object { $norm.IndexOf($_) -lt 0 })
    if ($missing.Count -eq 0) {
        return [pscustomobject]@{ Verified = $true; Screenshot = $img; Line = $line; Reason = '' }
    }
    return [pscustomobject]@{ Verified = $false; Screenshot = $img; Line = $line; Reason = "the CURRENT PERIOD line did not show $($tokens -join ' and ')" }
}
