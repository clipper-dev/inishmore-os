param([switch]$ConsoleMode)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
. (Join-Path $root 'scripts\Launcher-Git.ps1')
. (Join-Path $PSScriptRoot 'Launcher-Tray.ps1')

$serverPath = Join-Path $root 'app\server.js'
$bundledNode = Join-Path $root 'runtime\node.exe'
$nodePath = $env:INISHMORE_LAUNCHER_NODE
if (-not $nodePath) { $nodePath = $env:INISHMORE_NODE }
if (-not $nodePath) { $nodePath = $bundledNode }
$tray = $null
$restoreSignal = $null
$restoreAck = $null
$bootstrap = -not $ConsoleMode -and $env:INISHMORE_BOOTSTRAP -eq '1'
$env:INISHMORE_BOOTSTRAP = $null

function Confirm-LauncherReady {
    if ($script:bootstrap) {
        [Console]::Out.WriteLine('INISHMORE_READY')
        [Console]::Out.Flush()
        $script:bootstrap = $false
    }
}

$frame = 0
$lastScreen = ''
$version = ''
$updateHold = ''

function Get-ReleaseVersion {
    param([string]$Commit)

    try {
        $manifest = Get-Content -LiteralPath (Join-Path (Split-Path -Parent $serverPath) 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        $release = 'v' + $manifest.version
        if (-not $manifest.version) { $release = 'Unversioned' }
    } catch {
        $release = 'Unversioned'
    }
    if ($Commit) { $release += ' (' + $Commit + ')' }
    return $release
}

function Show-LauncherStatus {
    param([string]$Phase, [string]$Message, [string[]]$Details = @(), [string]$Url = '')

    # Leave requests queued during startup and update restarts.
    $restore = $Phase -eq 'Running' -and $Url -and $restoreSignal -and $restoreSignal.WaitOne(0)
    if ($restore) { [void](Open-LauncherBrowser $Url) }
    if ($tray) {
        Show-InishmoreTrayStatus -Tray $tray -Phase $Phase -Version $version -Message $Message -Details $Details -Url $Url
        if ($restore -and -not $tray.StopRequested) {
            & $tray.RestoreWindow
            [void]$restoreAck.Set()
        }
        return
    }

    if ($restore) { [void]$restoreAck.Set() }
    $interactive = -not [Console]::IsOutputRedirected
    $heading = "INISHMORE OS  |  $version"
    $status = "$Phase - $Message"
    $screen = (@($heading, $status) + $Details) -join "`n"
    if ($screen -cne $script:lastScreen) {
        if ($interactive) { Clear-Host }
        Write-Host $heading
        Write-Host $status
        foreach ($line in $Details) { Write-Host $line }
        if ($interactive -and $Phase -eq 'Running') { Write-Host 'Q or Ctrl+C to stop.' }
        $script:lastScreen = $screen
    }
    if ($interactive -and $Phase -in 'Starting', 'Git', 'Running') {
        $spinner = @('/', '|', '\', '-')
        $symbol = $spinner[$script:frame % $spinner.Count]
        [Console]::Write("`r  [" + $symbol + ']')
        $script:frame++
    }
}

function Test-StopRequested {
    if ($tray) { return $tray.StopRequested }
    if ([Console]::IsInputRedirected) { return $false }
    try {
        while ([Console]::KeyAvailable) {
            if ([Console]::ReadKey($true).Key -in 'Q', 'Escape') { return $true }
        }
    } catch {}
    return $false
}

function Show-LauncherOutcome {
    param([string]$Phase, [string]$Message, [string[]]$Details = @(), [string]$Url = '')

    Show-LauncherStatus $Phase $Message $Details $Url
    if ($tray) {
        & $tray.RestoreWindow
        while (-not $tray.StopRequested) {
            Start-Sleep -Milliseconds 140
            Show-LauncherStatus $Phase $Message $Details $Url
        }
    }
}

function Test-HostInUse {
    foreach ($process in Get-Process -Name 'node' -ErrorAction SilentlyContinue) {
        if ($process.Path -ieq $bundledNode) { return $true }
    }

    $port = 3000
    if ($env:PORT -and -not [int]::TryParse($env:PORT, [ref]$port)) { return $false }
    if ($port -le 0 -or $port -gt 65535) { return $false }
    $address = $env:HOST
    if (-not $address -or $address -eq '0.0.0.0') { $address = '127.0.0.1' }
    if ($address -eq '::') { $address = '::1' }
    $socket = [Net.Sockets.TcpClient]::new()
    try {
        $connection = $socket.ConnectAsync($address, $port)
        return $connection.Wait(400) -and $socket.Connected
    } catch {
        return $false
    } finally {
        $socket.Dispose()
    }
}

function Confirm-LauncherUpdate {
    param([string]$Branch, [int]$Count, [string]$Commit)

    if (Test-HostInUse) {
        $script:updateHold = 'Stop the running host before updating. Continuing with the installed copy.'
        return $false
    }
    if ($tray) {
        $accepted = Confirm-InishmoreTrayUpdate -Tray $tray -Branch $Branch -Count $Count -Commit $Commit
    } else {
        Show-LauncherStatus 'Git' 'Update available.' @("$Branch is $Count commit(s) behind. Available revision $Commit.")
        if (-not [Console]::IsOutputRedirected) { [Console]::WriteLine() }
        Write-Host 'Install the update? [y/N] ' -NoNewline
        $accepted = ([Console]::ReadLine() -match '^\s*y(?:es)?\s*$')
    }
    if ($accepted -and (Test-HostInUse)) {
        $script:updateHold = 'Stop the running host before updating. Continuing with the installed copy.'
        return $false
    }
    return $accepted
}

function Read-HostOutput {
    param($Monitor)

    # Drain both pipes while keeping a bounded error trace and the startup record.
    foreach ($stream in 'Output', 'Error') {
        $source = if ($stream -eq 'Output') { $Monitor.Process.StandardOutput } else { $Monitor.Process.StandardError }
        for ($lineCount = 0; $lineCount -lt 32; $lineCount++) {
            $task = $Monitor.$stream
            if (-not $task -or -not $task.IsCompleted) { break }
            $line = $task.GetAwaiter().GetResult()
            if ($null -eq $line) {
                $Monitor.$stream = $null
                break
            }
            $Monitor.$stream = $source.ReadLineAsync()
            if ($stream -eq 'Error' -and $line.Trim()) {
                $trace = ($Monitor.LastError + [Environment]::NewLine + $line).Trim()
                $Monitor.LastError = $trace.Substring([Math]::Max(0, $trace.Length - 3000))
            }
            if ($stream -eq 'Output' -and $Monitor.Startup -and $line -ceq 'INISHMORE_CHECK_NOW') {
                $Monitor.CheckRequested = $true
            }
            if ($stream -eq 'Output' -and -not $Monitor.Startup) {
                try {
                    $record = ConvertFrom-Json -InputObject $line
                    if ($record.state -in 'existing', 'running') { $Monitor.Startup = $record }
                } catch {}
            }
        }
    }
}

function Open-LauncherBrowser {
    param([string]$Url)

    if ($env:INISHMORE_NO_BROWSER -eq '1') { return }
    try {
        Start-Process -FilePath $Url
    } catch {
        return 'Open the address above manually in your browser.'
    }
}

# Only these messages can leave the update worker. Never forward raw Git
# output, paths, credentials or proxy settings to dashboard clients.
$updateErrors = @{
    network = 'Cannot reach GitHub. Check the host connection or proxy.'
    timeout = 'GitHub timed out. Check the connection on this PC.'
    certificate = 'GitHub certificate check failed. Check the PC clock and network.'
    access = 'GitHub access denied. Check the host network or proxy.'
    limit = 'GitHub request limit reached. Wait before retrying.'
    space = 'Free some space on the Windows user drive.'
    folder = 'Update folder locked or read-only. Check access on this PC.'
    verification = 'Downloaded files failed verification. Keeping the current app.'
    changed = 'Main changed during download. Try Force update again.'
    download = 'GitHub download failed. Check GitHub access on this PC.'
    worker = 'Updater could not run. Check the launcher files with Fix-Update-Inishmore.cmd.'
}

function Publish-UpdateStatus {
    param($Process, [string]$State, [string]$Message)

    $updates.time = [DateTime]::UtcNow.ToString('o')
    $updates.state = $State
    if ($State -ne 'failed') { $updates.reason = '' }
    $updates.message = $Message
    $json = $updates | ConvertTo-Json -Compress
    # The supervisor alone stages releases and decides when to restart.
    try { $Process.StandardInput.WriteLine($json) } catch {}
    if ($portable -and $State -ne 'checking') {
        # Bound local history even on an always-on host.
        try {
            if ((Get-Item -LiteralPath $history -ErrorAction SilentlyContinue).Length -gt 1MB) {
                [IO.File]::WriteAllText($history, '')
            }
            [IO.File]::AppendAllText($history, $json + [Environment]::NewLine)
        } catch {} # A locked log must never stop the host.
    }
}

function Start-LauncherHost {
    param([string]$UpdateMessage)

    $script:hostReady = $false

    if (-not (Test-Path -LiteralPath $nodePath -PathType Leaf)) { throw 'Missing portable runtime. Keep runtime\node.exe in the project folder.' }
    if (-not (Test-Path -LiteralPath $serverPath -PathType Leaf)) { throw 'Missing app\server.js. Keep the whole project folder together.' }

    $process = [Diagnostics.Process]::new()
    $childStarted = $false
    $worker = $null
    try {
        $process.StartInfo.FileName = (Resolve-Path -LiteralPath $nodePath).ProviderPath
        $process.StartInfo.Arguments = '"' + $serverPath + '" --supervised'
        $process.StartInfo.WorkingDirectory = (Get-Location).ProviderPath
        $process.StartInfo.UseShellExecute = $false
        $process.StartInfo.CreateNoWindow = $true
        $process.StartInfo.RedirectStandardInput = $true
        $process.StartInfo.RedirectStandardOutput = $true
        $process.StartInfo.RedirectStandardError = $true
        $process.StartInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
        $process.StartInfo.StandardErrorEncoding = [Text.Encoding]::UTF8
        $childStarted = $process.Start()
        $monitor = [pscustomobject]@{
            Process = $process
            Output = $process.StandardOutput.ReadLineAsync()
            Error = $process.StandardError.ReadLineAsync()
            LastError = ''
            Startup = $null
            CheckRequested = $false
        }
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while (-not $monitor.Startup) {
            Read-HostOutput $monitor
            if ($monitor.Startup) { break }
            if ($process.HasExited -and -not $monitor.Output -and -not $monitor.Error) {
                if ($monitor.LastError) { throw $monitor.LastError }
                throw "The host closed before it was ready (exit $($process.ExitCode))."
            }
            Show-LauncherStatus 'Starting' 'Opening the database and starting the host' @($UpdateMessage)
            if (Test-StopRequested) { return }
            if ($timer.Elapsed.TotalSeconds -gt 45) { throw 'The host did not become ready. Check the database location and try again.' }
            Start-Sleep -Milliseconds 130
        }

        $script:hostReady = $true
        $record = $monitor.Startup
        $phase = if ($record.state -eq 'existing') { 'Existing' } else { 'Running' }
        $databaseLabel = if ($record.databaseCreated) { 'Database created' } else { 'Database' }
        $details = @("Open on this PC: $($record.url)", "Port: $($record.port)")
        foreach ($address in $record.lan) { $details += "Onboard LAN: $address" }
        $details += "${databaseLabel}: $($record.database)", "Node.js $($record.node)"
        if ($portable) { $details += "Update log: $history" }
        if (-not $script:opened) {
            $browserMessage = Open-LauncherBrowser $record.url
            $script:opened = $true
        }
        if ($browserMessage) { $details += $browserMessage }

        if ($phase -eq 'Existing') {
            # The other host owns the lifetime of this dashboard. Do not
            # keep a second, idle tray holding this installation's mutex.
            Show-LauncherStatus $phase 'Inishmore OS is already running.' $details $record.url
            if ($browserMessage -and $bootstrap) { throw "Host already running. Open $($record.url) manually." }
            Confirm-LauncherReady
            return
        }
        # Commit a staged release only after the supervised host reports ready.
        if ($portable -and $revision -and $revision -ne $previous) {
            try {
                [IO.File]::WriteAllText($pointer, $revision)
                $script:previous = $revision
            } catch {
                $details += 'Cannot save the active version. Check update folder permissions.'
            }
        }
        if ($portable -and $failedCache) {
            # Only move the bad cache after the bundled app opens the same DB.
            # Otherwise a port or database failure could discard a good release.
            try {
                $bad = Join-Path $cache $failedCache
                $backup = Join-Path $cache ('rejected-' + [Guid]::NewGuid().ToString('N'))
                if ([IO.Directory]::Exists($bad)) { [IO.Directory]::Move($bad, $backup) }
                if ([IO.File]::ReadAllText($pointer).Trim() -ceq $failedCache) {
                    [IO.File]::Move($pointer, $backup + '.active')
                }
            } catch {
                $details += 'Could not move the failed update aside. Check update folder permissions.'
            }
            $script:failedCache = ''
        }
        if ($portable) {
            $updates.running = $revision
            if ($updates.state -eq 'restarting') {
                $updates.appliedAt = [DateTime]::UtcNow.ToString('o')
                Publish-UpdateStatus $process 'applied' "Updated to main $($revision.Substring(0,8)). Host restarted."
            } else {
                Publish-UpdateStatus $process $updates.state $UpdateMessage
            }
        } else {
            Publish-UpdateStatus $process 'manual' $UpdateMessage
        }
        while (-not $process.HasExited) {
            Read-HostOutput $monitor
            $summary = $updates.message
            if ($updates.checkedAt) {
                $localTime = ([DateTime]::Parse($updates.checkedAt)).ToLocalTime().ToString('yyyy-MM-dd HH:mm:ss')
                $summary += "  Last check: $localTime"
            }
            if ($tray) { $tray.MenuCheck.Enabled = $portable -and -not $worker }
            Show-LauncherStatus $phase $summary $details $record.url
            if (Test-StopRequested) {
                Show-LauncherStatus 'Starting' 'Stopping the host'
                return
            }
            if ($bootstrap -and $browserMessage -and $tray) { & $tray.RestoreWindow }
            Confirm-LauncherReady
            if ($portable -and ($monitor.CheckRequested -or ($tray -and $tray.CheckRequested))) {
                $monitor.CheckRequested = $false
                if ($tray) { $tray.CheckRequested = $false }
                $script:nextCheck = [DateTime]::UtcNow
            }
            if ($portable -and [DateTime]::UtcNow -ge $nextCheck) {
                try {
                    if (-not $worker) {
                        Publish-UpdateStatus $process 'checking' 'Checking GitHub main for updates...'
                        $failure = 'worker'
                        $worker = [Diagnostics.Process]::new()
                        $worker.StartInfo.FileName = $bundledNode
                        $worker.StartInfo.Arguments = '--use-system-ca --use-env-proxy "' + (Join-Path $PSScriptRoot 'stage-update.cjs') + '" "' + $cache + '" "' + $checked + '" "' + $revision + '"'
                        $worker.StartInfo.UseShellExecute = $false
                        $worker.StartInfo.CreateNoWindow = $true
                        $worker.StartInfo.RedirectStandardOutput = $true
                        [void]$worker.Start()
                    } elseif ($worker.HasExited) {
                        $result = $worker.StandardOutput.ReadToEnd() | ConvertFrom-Json
                        if ($worker.ExitCode -ne 0 -or $result.head -cnotmatch '^[0-9a-f]{40}$' -or $result.changed -isnot [bool]) {
                            if ($result.reason -and $updateErrors.ContainsKey($result.reason)) { $failure = $result.reason }
                            throw 'Invalid update response'
                        }
                        $worker.Dispose()
                        $worker = $null
                        $updates.checkedAt = [DateTime]::UtcNow.ToString('o')
                        $updates.main = $result.head
                        $script:nextCheck = [DateTime]::UtcNow.AddMinutes(5)
                        $short = $result.head.Substring(0,8)
                        if ($result.changed) {
                            $script:pending = $result.head
                            Publish-UpdateStatus $process 'restarting' "Downloaded main $short. Restarting host..."
                            return
                        }
                        $checked = $result.head
                        Publish-UpdateStatus $process 'current' "App matches main $short."
                    }
                } catch {
                    if ($worker) { $worker.Dispose(); $worker = $null }
                    $updates.checkedAt = [DateTime]::UtcNow.ToString('o')
                    $updates.reason = $failure
                    Publish-UpdateStatus $process 'failed' ($updateErrors[$failure] + ' Retrying in five minutes.')
                    $script:nextCheck = [DateTime]::UtcNow.AddMinutes(5)
                }
            }
            Start-Sleep -Milliseconds 140
        }
        Read-HostOutput $monitor
        if ($monitor.LastError) { throw $monitor.LastError }
        throw "The host stopped unexpectedly (exit $($process.ExitCode))."
    } finally {
        if ($tray) { $tray.MenuCheck.Enabled = $false }
        if ($worker) {
            try { if (-not $worker.HasExited) { $worker.Kill() } } catch {}
            $worker.Dispose()
        }
        if ($childStarted -and -not $process.HasExited) {
            try { $process.StandardInput.Close() } catch {}
            if (-not $process.WaitForExit(5000)) { $process.Kill() }
        }
        $process.Dispose()
    }
}

try {
    $version = Get-ReleaseVersion
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $lockId = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))).Replace('-', '') }
    finally { $hash.Dispose() }
    $mutex = [Threading.Mutex]::new($false, 'Local\InishmoreOS-' + $lockId)
    try {
        $restoreSignal = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::AutoReset, 'Local\InishmoreOS-restore-' + $lockId)
        $restoreAck = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset, 'Local\InishmoreOS-restored-' + $lockId)
        try { $ownsMutex = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
        if (-not $ownsMutex) {
            [void]$restoreAck.Reset()
            [void]$restoreSignal.Set()
            if ($ConsoleMode) {
                # This instance must not read back the signal it just sent to the owner.
                $restoreSignal.Dispose()
                $restoreSignal = $null
                Show-LauncherStatus 'Existing' 'This copy is already starting or running.'
                exit 0
            }
            # A launcher stopping its host may still own the mutex. Wait for
            # either a restore acknowledgement or ownership of the next start.
            $wait = [Diagnostics.Stopwatch]::StartNew()
            while (-not $ownsMutex) {
                try { $ownsMutex = $mutex.WaitOne(100) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
                if ($ownsMutex) { break }
                if ($restoreAck.WaitOne(0)) {
                    Confirm-LauncherReady
                    exit 0
                }
                if ($wait.Elapsed.TotalSeconds -gt 15) {
                    throw 'The other launcher did not respond. Check the tray for Inishmore OS and choose Stop host before retrying.'
                }
            }
            [void]$restoreSignal.Reset()
        }
        try {
            if (-not $ConsoleMode) {
                try { $tray = New-InishmoreTray }
                catch {
                    if ($bootstrap) { throw }
                    $notice = New-Object -ComObject WScript.Shell
                    [void]$notice.Popup("Cannot open the notification area icon. Run Start-Inishmore.cmd --console for diagnostics.`r`n$($_.Exception.Message)", 0, 'Inishmore OS', 16)
                    exit 1
                }
            }
            Show-LauncherStatus 'Starting' 'Checking the installation'
            $portable = -not (Test-Path -LiteralPath (Join-Path $root '.git')) -and $env:INISHMORE_SKIP_UPDATE -ne '1'
            $updates = [ordered]@{
                canForce = $portable; reason = ''
                state = 'checking'; message = ''; running = ''; main = ''
                checkedAt = ''; appliedAt = ''; time = ''
            }
            if ($portable) {
                $cache = Join-Path $env:LOCALAPPDATA "InishmoreOS\updates\$($lockId.Substring(0,16))"
                $pointer = Join-Path $cache 'active'
                $history = Join-Path $cache 'updates.log'
                $previous = ''
                $failedCache = ''
                try {
                    if ([IO.File]::Exists($pointer)) {
                        $saved = [IO.File]::ReadAllText($pointer).Trim()
                        if ($saved -cmatch '^[0-9a-f]{40}$') { $previous = $saved }
                    }
                } catch { $previous = '' }
                $pending = $previous
                $nextCheck = [DateTime]::UtcNow
                $message = 'Automatic updates from main enabled.'
                do {
                    $revision = $pending
                    $checked = $revision
                    $pending = ''
                    $serverPath = Join-Path $root 'app\server.js'
                    if ($revision) { $serverPath = "$cache\$revision\app\server.js" }
                    $version = Get-ReleaseVersion ($revision -replace '^(.{8}).*$', '$1')
                    try { Start-LauncherHost $message }
                    catch {
                        if (-not $revision -or $hostReady) { throw }
                        $updates.state = 'rollback'
                        if ($revision -eq $previous) {
                            if ($_.Exception.Message -match 'Port .*already in use|database|SQLite|Missing portable runtime') { throw }
                            $failedCache = $revision
                            $previous = ''
                            $message = "Saved update $($revision.Substring(0,8)) failed. Started bundled app."
                            $nextCheck = [DateTime]::UtcNow
                        } else {
                            $message = 'Update failed to start. Restored previous app.'
                            $nextCheck = [DateTime]::UtcNow.AddMinutes(5)
                        }
                        $pending = $previous
                        if (-not $pending) { $pending = 'bundled' }
                    }
                    $again = [bool]$pending
                    if ($pending -eq 'bundled') { $pending = '' }
                } while ($again -and -not (Test-StopRequested))
            } else {
                $update = Invoke-InishmoreGitUpdate -Root $root -Skip:($env:INISHMORE_SKIP_UPDATE -eq '1') -Progress {
                    param($message)
                    Show-LauncherStatus 'Git' $message
                } -Confirm {
                    param($branch, $count, $commit)
                    Confirm-LauncherUpdate $branch $count $commit
                }
                if ($update.Fatal) { throw $update.Message }
                $version = Get-ReleaseVersion $update.Commit
                $message = if ($updateHold) { $updateHold } else { $update.Message }
                if (-not (Test-StopRequested)) { Start-LauncherHost $message }
            }
        } finally {
            $mutex.ReleaseMutex()
        }
    } finally {
        if ($restoreAck) { $restoreAck.Dispose() }
        if ($restoreSignal) { $restoreSignal.Dispose() }
        $restoreSignal = $null
        $mutex.Dispose()
    }
} catch {
    if ($bootstrap) {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1
    }
    Show-LauncherOutcome 'Error' 'Inishmore OS could not start or stay running.' @($_.Exception.Message)
    exit 1
} finally {
    if ($tray) { Close-InishmoreTray -Tray $tray }
}
