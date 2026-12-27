@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Inishmore OS - Update and repair
echo.
echo   Inishmore OS  /  Update and repair
echo   Leave this window open until the integrity check finishes.
echo.
set "INISHMORE_REPAIR_FILE=%~f0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $parts=[IO.File]::ReadAllText($env:INISHMORE_REPAIR_FILE) -split '(?m)^::POWERSHELL\r?$',2; if ($parts.Count -ne 2) { throw 'Incomplete recovery file.' }; & ([ScriptBlock]::Create($parts[1]))"
if errorlevel 1 goto failed
echo.
pause
exit /b 0
:failed
echo.
echo   REPAIR INCOMPLETE. See the message above.
echo   Log location: "%LOCALAPPDATA%\InishmoreOS\repair.log"
pause
exit /b 1

::POWERSHELL
# Standalone recovery for ZIP installs. No local Node, Git or app code is run.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repo = 'clipper-dev/inishmore-os'
$root = [IO.Path]::GetDirectoryName($env:INISHMORE_REPAIR_FILE)
$local = [IO.Path]::Combine($env:LOCALAPPDATA,'InishmoreOS')
$logFile = [IO.Path]::Combine($local,'repair.log')
$sha = [Security.Cryptography.SHA256]::Create()
$held = $false
$mutex = $null
$resources = @{}
$workspace = $null
$success = $false
$undo = [Collections.Generic.List[object]]::new()
$checkedDirs = @{}
$token = [Guid]::NewGuid().ToString('N').Substring(0,8)
$backupName = 'Before-repair-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $token
$backups = @{}
$staged = @{}
$changes = [Collections.Generic.List[object]]::new()

function Write-Report([string]$Text, [switch]$Quiet) {
    if (!$Quiet) { Write-Host ('  ' + $Text) }
    [IO.File]::AppendAllText($logFile, (Get-Date -Format 'HH:mm:ss') + '  ' + $Text + [Environment]::NewLine)
}

function Get-Hex([byte[]]$Bytes) {
    [BitConverter]::ToString($Bytes).Replace('-','').ToLowerInvariant()
}

function Get-Digest([string]$File) {
    $stream = [IO.File]::OpenRead($File)
    try { Get-Hex $sha.ComputeHash($stream) } finally { $stream.Dispose() }
}

function Assert-Directory([string]$Folder) {
    if ($checkedDirs.ContainsKey($Folder)) { return }
    $parent = [IO.Path]::GetDirectoryName($Folder)
    if ($parent -and $Folder -ne $root -and $Folder -ne $local) { Assert-Directory $parent }
    $dir = [IO.DirectoryInfo]::new($Folder)
    if ($dir.Exists -and ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Cannot repair through a linked folder. Check $Folder"
    }
    if ([IO.File]::Exists($Folder)) { throw "Expected a folder at $Folder" }
    $checkedDirs[$Folder] = $true
}

function Test-PlainFile([string]$File) {
    Assert-Directory ([IO.Path]::GetDirectoryName($File))
    $info = [IO.FileInfo]::new($File)
    if ($info.Exists) {
        if ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked file left unchanged. Check $File" }
        return $true
    }
    if ([IO.Directory]::Exists($File)) { throw "Expected a file at $File" }
    return $false
}

# HTTPS supplies the release and its tree. Only files within the application,
# launcher and runtime are eligible. No paths from the user's data directory.
function Get-CurrentRelease {
    $api = "https://api.github.com/repos/$repo"
    $headers = @{'User-Agent'='Inishmore-OS-Repair'; 'Cache-Control'='no-cache'}
    $ref = Invoke-RestMethod -Uri "$api/git/ref/heads/main" -Headers $headers -TimeoutSec 30 -UseBasicParsing
    if ($ref.object.sha -cnotmatch '^[0-9a-f]{40}$') { throw 'No GitHub main revision returned.' }
    $rev = $ref.object.sha
    $tree = Invoke-RestMethod -Uri "$api/git/trees/${rev}?recursive=1" -Headers $headers -TimeoutSec 90 -UseBasicParsing
    if ($tree.truncated -or !$tree.tree) { throw 'Incomplete release list.' }
    $table = @{}
    foreach ($item in $tree.tree) {
        $name = $item.path
        if ($item.type -eq 'tree' -or $name -cnotmatch '^(app/|runtime/|Start-Inishmore\.cmd$|scripts/Launcher-Git\.ps1$)') { continue }
        if ($name -cnotmatch '^[A-Za-z0-9_.@+/-]+$' -or $name -match '//|\.(/|$)|(^|/)\.git(/|$)|\.(db|sqlite3?)(-|$)' -or
            $item.type -ne 'blob' -or $item.mode -notin '100644','100755' -or
            $item.sha -cnotmatch '^[0-9a-f]{40}$' -or $table.ContainsKey($name)) { throw "Unsupported release entry $name" }
        $table[$name] = [pscustomobject]@{Name=$name; Length=[long]$item.size; GitId=$item.sha}
    }
    foreach ($required in 'Start-Inishmore.cmd','app/server.js','app/version.json','app/launcher/start-tray.cjs',
        'app/launcher/Start-Inishmore.ps1','app/launcher/Launcher-Tray.ps1','app/web/Inishmore-OS.html',
        'scripts/Launcher-Git.ps1','runtime/node.exe','runtime/git/cmd/git.exe','runtime/npm.cmd') {
        if (!$table[$required]) { throw "Release missing $required" }
    }
    Write-Report "Updating to GitHub main $($rev.Substring(0,8))."
    return @{Id=$rev; Files=$table}
}

# Compare exact bytes, even if the version number and file size look right.
function Test-ReleaseFile([string]$File, $Spec) {
    if ([IO.FileInfo]::new($File).Length -ne $Spec.Length) { return $false }
    if ($Spec.Name -eq 'active') { return (Get-Digest $File) -eq $Spec.Hash }
    $blob = [Security.Cryptography.SHA1]::Create()
    $header = [Text.Encoding]::ASCII.GetBytes("blob $($Spec.Length)" + [char]0)
    $stream = [IO.File]::OpenRead($File)
    try {
        [void]$blob.TransformBlock($header,0,$header.Length,$header,0)
        return (Get-Hex $blob.ComputeHash($stream)) -ceq $Spec.GitId
    } finally { $stream.Dispose(); $blob.Dispose() }
}

function Add-Check([string]$Base, $Spec, [string]$Label) {
    $file = [IO.Path]::Combine($Base,$Spec.Name)
    $found = Test-PlainFile $file
    if ($found -and (Test-ReleaseFile $file $Spec)) {
        if (!$staged.ContainsKey($Spec.Name)) { $staged[$Spec.Name] = $file }
        return
    }
    $reason = if ($found) { 'Different' } else { 'Missing' }
    Write-Report "$reason  $Label/$($Spec.Name)" -Quiet
    $changes.Add([pscustomobject]@{Base=$Base;Spec=$Spec;File=$file;Found=$found})
}

function Copy-Entry($Entry,[string]$File) {
    $s = $Entry.Open()
    try {
        $dest = [IO.File]::Open($File,[IO.FileMode]::CreateNew)
        try { $s.CopyTo($dest) } finally { $dest.Dispose() }
    } finally { $s.Dispose() }
}

function Get-RepairFiles {
    $needs = @{}
    foreach ($change in $changes) {
        $spec = $change.Spec
        if (!$staged.ContainsKey($spec.Name)) { $needs[$spec.Name] = $spec }
    }
    if (!$needs.Count) { return }
    Write-Report "Fetching $($needs.Count) replacement file(s) from the official repository."
    if ($needs.Count -gt 40) {
        Write-Report 'Many files need repair. Downloading one archive for the replacements.'
        $zip = [IO.Path]::Combine($workspace,'release.zip')
        Invoke-WebRequest -UseBasicParsing -Uri "https://codeload.github.com/$repo/zip/$commit" -OutFile $zip -TimeoutSec 600
        $resources.Download = [IO.Compression.ZipFile]::OpenRead($zip)
    }
    foreach ($spec in $needs.Values) {
        $file = [IO.Path]::Combine($workspace,[Guid]::NewGuid().ToString('N'))
        $name = $spec.Name
        if ($resources.Download) {
            $entry = $resources.Download.GetEntry("inishmore-os-$commit/$name")
            if (!$entry -or $entry.Length -ne $spec.Length) { throw "Incomplete download for $name" }
            Copy-Entry $entry $file
        } else {
            Write-Report "Downloading $name"
            Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/$repo/$commit/$name" -OutFile $file -TimeoutSec 300
        }
        if (!(Test-ReleaseFile $file $spec)) { throw "GitHub file verification failed for $name" }
        $staged[$name] = $file
    }
}

function Install-Verified($Change) {
    $file = $Change.File
    $spec = $Change.Spec
    $base = $Change.Base
    $old = $null
    if ($Change.Found) {
        if ($base -eq $target) { $base = $cache }
        if (!$backups.ContainsKey($base)) {
            $save = [IO.Path]::Combine($base,$backupName)
            [void][IO.Directory]::CreateDirectory($save)
            $backups[$base] = $save
            Write-Report "Backup  $save"
        }
        $old = [IO.Path]::Combine($backups[$base],$spec.Name)
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($old))
    }
    $dir = [IO.Path]::GetDirectoryName($file)
    [void][IO.Directory]::CreateDirectory($dir)
    $temp = [IO.Path]::Combine($dir,".fix-$token")
    [IO.File]::Copy($staged[$spec.Name],$temp,$false)
    try {
        if (!(Test-ReleaseFile $temp $spec)) { throw "Could not verify the replacement for $file" }
        if ($old) { [IO.File]::Move($file,$old) }
        $undo.Add([pscustomobject]@{File=$file;Old=$old;Spec=$spec})
        [IO.File]::Move($temp,$file)
        if (!(Test-ReleaseFile $file $spec)) { throw "Failed the final check for $file" }
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}

function Undo-Changes {
    for ($i=$undo.Count-1; $i -ge 0; $i--) {
        $item = $undo[$i]
        try {
            if ([IO.File]::Exists($item.File)) {
                if (!(Test-ReleaseFile $item.File $item.Spec)) { throw "File changed during repair: $($item.File)" }
                [IO.File]::Delete($item.File)
            }
            if ($item.Old) { [IO.File]::Move($item.Old,$item.File) }
        } catch { Write-Host "Restore manually from backup. $($_.Exception.Message)" }
    }
}

function Assert-NoDowngrade([string]$Location,[version]$ReleaseVersion) {
    $file = [IO.Path]::Combine($Location,'app','version.json')
    if (!(Test-PlainFile $file)) { return }
    try { $installed = [version]([IO.File]::ReadAllText($file) | ConvertFrom-Json).version }
    catch { return }
    if ($installed -gt $ReleaseVersion) { throw "This PC has v$installed. Reconnect to GitHub to avoid downgrading." }
}

try {
    [void][IO.Directory]::CreateDirectory($local)
    Write-Report "Inishmore OS repair  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
    Write-Report "Folder  $root"
    Write-Report "Log     $logFile"
    if (Test-Path -LiteralPath ([IO.Path]::Combine($root,'.git'))) { throw 'Use this repair file in an extracted installation, outside a Git checkout.' }
    $markers = @('Start-Inishmore.cmd','app/version.json','app/server.js','app/web/Inishmore-OS.html',
        'app/launcher/Start-Inishmore.ps1','scripts/Launcher-Git.ps1','runtime/node.exe','runtime/git/cmd/git.exe')
    $present = @($markers | Where-Object { [IO.File]::Exists([IO.Path]::Combine($root,$_)) })
    if ($present.Count -lt 2 -or !($present -match '^(Start-Inishmore|app/web/Inishmore|app/launcher/Start-Inishmore|scripts/Launcher-Git)')) {
        throw 'Put Fix-Update-Inishmore.cmd in your Inishmore OS folder beside Start-Inishmore.cmd, then double-click it.'
    }
    $lockId = (Get-Hex $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))).ToUpperInvariant()
    $mutex = [Threading.Mutex]::new($false,('Local\InishmoreOS-'+$lockId))
    try { $held = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw 'The launcher is still running. Choose Stop host in the tray, then run this file again.' }
    $cache = [IO.Path]::Combine($local,'updates',$lockId.Substring(0,16))
    $pointer = [IO.Path]::Combine($cache,'active')
    $saved = if (Test-PlainFile $pointer) { [IO.File]::ReadAllText($pointer) } else { '' }
    $workspace = [IO.Path]::Combine($local,('repair-'+$token))
    [void][IO.Directory]::CreateDirectory($workspace)
    Add-Type -AssemblyName System.IO.Compression,System.IO.Compression.FileSystem
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Write-Report 'Checking GitHub for the current release...'
    $release = Get-CurrentRelease
    $commit = $release.Id
    $target = [IO.Path]::Combine($cache,$commit)
    Assert-Directory $target
    $files = $release.Files
    $appFiles = @($files.Values | Where-Object { $_.Name.StartsWith('app/') })
    Write-Report "Checking $($files.Count) installation files. A shared drive may take several minutes."
    $count = 0
    foreach ($spec in $files.Values) {
        Add-Check $root $spec 'Install'
        $count++
        if ($count % 500 -eq 0) { Write-Host "  Checked $count of $($files.Count)..." }
    }
    $installCount = $changes.Count
    Write-Report "Installation files to restore or update  $installCount"
    foreach ($spec in $appFiles) { Add-Check $target $spec 'Cache' }
    Write-Report "Cached app files to restore or update   $($changes.Count - $installCount)"
    if ($saved -cne $commit) { Write-Report 'The active release selection will be refreshed.' }
    Write-Report 'Preparing and verifying replacements...'
    Get-RepairFiles
    $version = [version]([IO.File]::ReadAllText($staged['app/version.json']) | ConvertFrom-Json).version
    Assert-NoDowngrade $root $version
    if ($saved -cmatch '^[0-9a-f]{40}$') { Assert-NoDowngrade ([IO.Path]::Combine($cache,$saved)) $version }
    if ($env:INISHMORE_DB_PATH) {
        $db = [IO.Path]::GetFullPath($env:INISHMORE_DB_PATH)
        if ($db -eq $pointer) { throw 'The update pointer overlaps the configured database.' }
        foreach ($change in $changes) {
            if ([IO.Path]::GetFullPath($change.File) -eq $db) { throw 'A replacement would overlap the configured database. No files replaced.' }
        }
    }
    foreach ($change in $changes) { Install-Verified $change }
    if ($saved -cne $commit) {
        $selection = [IO.Path]::Combine($workspace,'active')
        [IO.File]::WriteAllText($selection,$commit)
        $staged['active'] = $selection
        $spec = [pscustomobject]@{Name='active';Length=40;Hash=(Get-Digest $selection)}
        Install-Verified ([pscustomobject]@{Base=$cache;Spec=$spec;File=$pointer;Found=[IO.File]::Exists($pointer)})
    }
    $success = $true
    Write-Report "PASSED   v$version   |   $($changes.Count) files restored or updated"
    Write-Report 'Update complete. The app remains stopped. Open Start-Inishmore.cmd when ready.'
} catch {
    $message = $_.Exception.Message
    try {
        Write-Report "ERROR   $message"
        Write-Report $_.ScriptStackTrace -Quiet
    } catch { Write-Host "  ERROR   $message" }
    if (!$success -and $undo.Count) {
        Write-Host '  Restoring previous files...'
        Undo-Changes
    }
} finally {
    if ($resources.Download) { $resources.Download.Dispose() }
    if ($workspace -and [IO.Directory]::Exists($workspace)) {
        try { [IO.Directory]::Delete($workspace,$true) } catch { Write-Host "  Temporary files remain at $workspace" }
    }
    if ($held) { $mutex.ReleaseMutex() }
    if ($mutex) { $mutex.Dispose() }
    $sha.Dispose()
}
if (!$success) { exit 1 }
