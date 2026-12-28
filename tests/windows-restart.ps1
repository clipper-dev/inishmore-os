# Exercise the distributed CMD files and the real WinForms Stop host button.
# Run on a disposable Windows Actions runner with full history and Chrome.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Requires Windows CI' }
$work = Join-Path $env:RUNNER_TEMP ('Inishmore ' + [Guid]::NewGuid().ToString('N').Substring(0,8))
[void][IO.Directory]::CreateDirectory($work)
$env:LOCALAPPDATA = Join-Path $work 'Local'
$env:INISHMORE_DB_PATH = Join-Path $work 'host data\test.db'
$env:INISHMORE_NO_BROWSER = '1'
$env:HOST = '0.0.0.0'
$env:PORT = '3000'
$url = 'http://127.0.0.1:3000'
$chrome = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Export-Install([string]$Revision, [string]$Folder) {
    $zip = "$Folder.zip"
    git -c core.autocrlf=false archive --format=zip -o $zip $Revision -- Start-Inishmore.cmd Fix-Update-Inishmore.cmd app scripts/Launcher-Git.ps1 runtime
    if ($LASTEXITCODE) { throw 'Could not export ZIP installation' }
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$Folder)
}
function Test-Online {
    try { return (Invoke-RestMethod "$url/api/health" -TimeoutSec 2 -DisableKeepAlive).app -eq 'inishmore-os' }
    catch { return $false }
}
function Start-Dashboard {
    & $env:ComSpec /d /c 'Start-Inishmore.cmd <nul'
    if ($LASTEXITCODE) { throw "Start-Inishmore.cmd exited with $LASTEXITCODE" }
    Start-Sleep -Seconds 2
    if (!(Test-Online)) { throw 'The dashboard went offline after CMD exited' }
}

# Identify the window by this test's PowerShell script path, not its title alone.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class TrayButton {
    private delegate bool Callback(IntPtr window, IntPtr state);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, Callback callback, IntPtr state);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, StringBuilder text);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    public static bool Stop(IntPtr parent) {
        if (parent == IntPtr.Zero) return false;
        bool sent = false;
        EnumChildWindows(parent, delegate(IntPtr h, IntPtr state) {
            var text = new StringBuilder(128);
            SendMessage(h, 0x000D, (IntPtr)text.Capacity, text);
            if (text.ToString() == "Stop host") sent = PostMessage(h, 0x00F5, IntPtr.Zero, IntPtr.Zero);
            return !sent;
        }, IntPtr.Zero);
        return sent;
    }
}
'@

function Stop-Dashboard {
    # Double-click again to show the host window, then click Stop host.
    Start-Dashboard
    $scriptPath = Join-Path (Get-Location).Path 'app\launcher\Start-Inishmore.ps1'
    $owner = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($scriptPath) })
    if ($owner.Count -ne 1) { throw "Expected one tray supervisor, found $($owner.Count)" }
    $process = Get-Process -Id $owner[0].ProcessId
    if (![TrayButton]::Stop($process.MainWindowHandle)) { throw 'Stop host button not found' }
    if (!$process.WaitForExit(15000) -or (Test-Online)) { throw 'Stop host failed to close the launcher and server' }
    Write-Host 'Stop host closed the tray and released port 3000.'
}

if (Test-Online) { throw 'Port already serves Inishmore OS' }
$folder = Join-Path $work 'Deck & Share (F)'
Export-Install 'origin/main' $folder
Copy-Item 'Fix-Update-Inishmore.cmd' $folder -Force
Push-Location $folder
try {
    [IO.File]::WriteAllText((Join-Path $folder 'app\launcher\start-tray.cjs'),'corrupted')
    [IO.File]::Delete((Join-Path $folder 'Start-Inishmore.cmd'))
    & $env:ComSpec /d /c 'Fix-Update-Inishmore.cmd <nul'
    if ($LASTEXITCODE -or (Test-Online)) { throw 'Recovery failed or started the host' }
    if (!(Test-Path 'Start-Inishmore.cmd') -or !(Select-String 'INISHMORE_READY' 'app\launcher\start-tray.cjs' -Quiet)) {
        throw 'Recovery did not replace the damaged files'
    }
} finally { Pop-Location }

# Repair targets published main. Before merging, exercise the candidate
# separately so the automatic updater cannot replace it with the older main.
if ($env:GITHUB_REF -ne 'refs/heads/main') {
    $folder = Join-Path $work 'Candidate & Share (F)'
    Export-Install 'HEAD' $folder
    $env:INISHMORE_SKIP_UPDATE = '1'
}
Push-Location $folder
try {
    $version = (Get-Content 'app\version.json' -Raw | ConvertFrom-Json).version
    foreach ($cycle in 1,2) {
        Start-Dashboard
        $status = Invoke-RestMethod "$url/api/updates"
        if ($status.version -ne $version) { throw "Unexpected host version $($status.version)" }
        if (!$status.lan) { throw 'No onboard URL advertised on the Windows host' }
        $onboard = $status.lan[0]
        $client = Invoke-RestMethod ($onboard + 'api/updates') -TimeoutSec 10
        if ($client.local -or $client.lan -or $client.startedAt -ne $status.startedAt) {
            throw 'The onboard URL must reach the same host without exposing host controls'
        }
        if ($cycle -eq 1) {
            $firstStart = $status.startedAt
            Invoke-RestMethod "$url/api/data/restartTest" -Method Put -ContentType 'application/json' -Body '{"saved":true}' | Out-Null
        } elseif ($status.startedAt -eq $firstStart -or !(Invoke-RestMethod "$url/api/data/restartTest").saved) {
            throw 'Restart did not reopen the saved data in a new host'
        }
        if (!(Invoke-RestMethod ($onboard + 'api/data/restartTest') -TimeoutSec 10).saved) {
            throw 'The LAN client could not read the shared test record'
        }
        Write-Host "Cycle $cycle verified the same saved record over the Windows LAN address."
        $profile = Join-Path $work "Chrome$cycle"
        $argsChrome = @('--headless=new','--disable-gpu','--no-first-run','--virtual-time-budget=5000',"--user-data-dir=$profile")
        $dom = & $chrome @argsChrome --dump-dom "$url/" | Out-String
        if (!$dom.Contains("Inishmore OS v$version") -or !$dom.Contains('Shipboard tools')) {
            throw 'Chrome did not render the dashboard and live version'
        }
        if ($cycle -eq 2) {
            $shot = Join-Path $env:RUNNER_TEMP 'reopened.png'
            & $chrome @argsChrome '--window-size=1440,1080' "--screenshot=$shot" "$url/" | Out-Host
            if (!(Test-Path $shot)) { throw 'Missing Chrome screenshot' }
        }
        if (!(Test-Online)) { throw 'Lost the server during the page load' }
        Write-Host "Cycle $cycle rendered v$version in Chrome after CMD exit. Started $($status.startedAt)"
        Stop-Dashboard
    }
    Write-Host 'PASSED: launched twice with the same database, verified saved data and stopped twice.'
} finally {
    Pop-Location
    foreach ($log in 'startup.log','repair.log') {
        $path = Join-Path $env:LOCALAPPDATA "InishmoreOS\$log"
        if (Test-Path $path) { Get-Content $path -Tail 10 }
    }
}

# A repaired cache already points at main. Start a real older ZIP with no
# cache as well, so the test has to transfer app/ and activate a new host.
$env:INISHMORE_SKIP_UPDATE = '0'
$folder = Join-Path $work 'Older ZIP'
Export-Install 'bdc7397' $folder
# Baseline diagnosis on a clean runner, before installing the candidate.
if ($env:GITHUB_REF -ne 'refs/heads/main') {
    Push-Location $folder
    try {
        & .\runtime\node.exe -e "try{console.log('Stock stage:',require('./app/launcher/stage-update.cjs')(process.argv[1],''))}catch(e){console.log('Stock updater error:',e.message.slice(0,800))}" (Join-Path $work 'Stock')
    } finally { Pop-Location }
}
# Keep the old app and use the launcher under test.
Copy-Item 'app\launcher\*' (Join-Path $folder 'app\launcher') -Force
$expected = (git rev-parse origin/main).Trim()
Push-Location $folder
try {
    Start-Dashboard
    function Wait-Update([string]$State, [string]$Previous) {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while ($timer.Elapsed.TotalSeconds -lt 240) {
            $info = $null
            try { $info = Invoke-RestMethod "$url/api/updates" -TimeoutSec 3 -DisableKeepAlive } catch {}
            if ($info.state -in 'failed','rollback') { throw "Update $($info.state): $($info.reason)" }
            if ($info.state -eq $State -and $info.checkedAt -ne $Previous -and $info.running -eq $expected) {
                Write-Host "PASSED $State v$($info.version) $expected"
                return $info
            }
            Start-Sleep -Milliseconds 500
        }
        throw "Expected $State at $expected. Last status: $($info | ConvertTo-Json -Compress)"
    }
    $applied = Wait-Update 'applied' ''
    if (!(Invoke-RestMethod "$url/api/data/restartTest").saved) { throw 'Upgrade lost the saved record' }
    Stop-Dashboard
    Start-Dashboard
    $current = Wait-Update 'current' ''
    Invoke-RestMethod "$url/api/updates/check" -Method Post -Headers @{'Origin'=$url;'X-Inishmore-Update'='check'} | Out-Null
    $forced = Wait-Update 'current' $current.checkedAt
    if ($forced.startedAt -ne $current.startedAt) { throw 'Unchanged host restarted on force update' }
    Stop-Dashboard
} finally {
    Get-ChildItem "$env:LOCALAPPDATA\InishmoreOS\updates" -Filter updates.log -Recurse | ForEach-Object { Get-Content $_.FullName -Tail 5 }
    Pop-Location
}

# Test the independent one-file update on a copy without an active cache.
$folder = Join-Path $work 'Offline & Share'
Export-Install 'bdc7397' $folder
$patch = Join-Path $folder 'Inishmore-Offline-Update.cmd'
python scripts/build-offline-repair.py $patch
if ($LASTEXITCODE) { throw 'Could not package the offline repair' }
$version = (Get-Content 'app\version.json' -Raw | ConvertFrom-Json).version
Push-Location $folder
try {
    [IO.File]::WriteAllText((Join-Path $folder 'app\launcher\stage-update.cjs'),'corrupted')
    & $env:ComSpec /d /c 'Inishmore-Offline-Update.cmd <nul'
    if ($LASTEXITCODE -or (Test-Online)) { throw 'Offline patch failed or started the host' }
    if ((Get-Content 'app\version.json' -Raw | ConvertFrom-Json).version -ne $version) { throw 'Offline patch installed the wrong version' }
    if (!(Select-String 'copyRelease' 'app\launcher\stage-update.cjs' -Quiet)) { throw 'Offline patch did not restore updater' }
    $env:INISHMORE_SKIP_UPDATE = '1'
    Start-Dashboard
    if (!(Invoke-RestMethod "$url/api/data/restartTest").saved) { throw 'Offline patch lost the saved record' }
    Stop-Dashboard
    Write-Host "PASSED offline update from 1.6.0 to $version with saved data"
} finally { Pop-Location }
