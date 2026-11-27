function New-InishmoreGitResult {
    param([string]$Commit = '', [string]$Message, [bool]$Fatal = $false)

    [pscustomobject]@{ Commit = $Commit; Message = $Message; Fatal = $Fatal }
}

function ConvertTo-InishmoreGitArgument {
    param([AllowEmptyString()][string]$Value)

    # ProcessStartInfo in Windows PowerShell lacks ArgumentList. Escape for the
    # Windows argument parser, including a backslash immediately before a quote.
    '"' + (($Value -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}

function Invoke-InishmoreGitProcess {
    param(
        [string]$Git, [string]$Root, [string[]]$GitArguments,
        [int]$TimeoutMs = 5000, [scriptblock]$Progress, [string]$Activity
    )

    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $Git
    $info.Arguments = ($GitArguments | ForEach-Object { ConvertTo-InishmoreGitArgument $_ }) -join ' '
    $info.WorkingDirectory = $Root
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8
    $info.StandardErrorEncoding = [Text.Encoding]::UTF8

    # Shells opened by a different Git project can carry repo-specific overrides.
    foreach ($variable in @('GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
            'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT')) {
        $info.EnvironmentVariables.Remove($variable)
    }
    $info.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'
    $info.EnvironmentVariables['GCM_INTERACTIVE'] = 'Never'
    $info.EnvironmentVariables['SSH_ASKPASS_REQUIRE'] = 'never'
    $info.EnvironmentVariables['GIT_OPTIONAL_LOCKS'] = '0'

    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $info
    try {
        [void]$process.Start()
        $process.StandardInput.Close()
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        $timer = [Diagnostics.Stopwatch]::StartNew()
        if ($Progress -and $Activity) { & $Progress $Activity | Out-Null }
        while (-not $process.WaitForExit(200) -or -not $stdout.IsCompleted -or -not $stderr.IsCompleted) {
            if ($timer.ElapsedMilliseconds -ge $TimeoutMs) {
                if (-not $process.HasExited) {
                    $taskKill = Join-Path ([Environment]::SystemDirectory) 'taskkill.exe'
                    try { & $taskKill /PID $process.Id /T /F *> $null } catch {}
                    # Managed Windows hosts can deny the process-tree query.
                    if (-not $process.HasExited) { try { $process.Kill() } catch {} }
                    [void]$process.WaitForExit(500)
                }
                return [pscustomobject]@{ Code = -1; Text = '' }
            }
            if ($Progress -and $Activity) { & $Progress $Activity | Out-Null }
            if ($process.HasExited) { Start-Sleep -Milliseconds 30 }
        }
        [pscustomobject]@{ Code = $process.ExitCode; Text = $stdout.Result.TrimEnd("`r", "`n") }
    } finally {
        $process.Dispose()
    }
}

function Get-InishmoreGitTree {
    param([string]$Git, [string]$Root)

    $result = Invoke-InishmoreGitProcess $Git $Root @('rev-parse', '--show-toplevel', '--absolute-git-dir')
    if ($result.Code -ne 0) { return }
    $paths = $result.Text -split '\r?\n'
    if ($paths.Count -ne 2) { return }
    $top = [IO.Path]::GetFullPath($paths[0]).TrimEnd('\', '/')
    if (-not [string]::Equals($top, $Root.TrimEnd('\', '/'), [StringComparison]::OrdinalIgnoreCase)) { return }
    return $paths[1]
}

function Get-InishmoreGitCheckout {
    param([string]$Git, [string]$Root, [string]$GitDir)

    $head = Invoke-InishmoreGitProcess $Git $Root @('rev-parse', '--verify', 'HEAD')
    if ($head.Code -ne 0 -or $head.Text -notmatch '^(?:[0-9a-f]{40}|[0-9a-f]{64})$') { return }

    $status = Invoke-InishmoreGitProcess $Git $Root @('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none')
    if ($status.Code -ne 0) { return }
    $busy = @('MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_START', 'rebase-apply', 'rebase-merge', 'sequencer') |
        Where-Object { Test-Path -LiteralPath (Join-Path $GitDir $_) } | Select-Object -First 1
    $branch = Invoke-InishmoreGitProcess $Git $Root @('symbolic-ref', '--quiet', 'HEAD')
    [pscustomobject]@{
        Head = $head.Text
        Branch = $branch.Text
        Clean = -not $busy -and -not $status.Text
    }
}

function Get-InishmoreGitUpstream {
    param([string]$Git, [string]$Root, [string]$Branch)

    $upstream = Invoke-InishmoreGitProcess $Git $Root @('for-each-ref', '--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)', '--', $Branch)
    if ($upstream.Code -ne 0) { return }
    $fields = $upstream.Text.Split([char]0)
    if ($fields.Count -ne 3 -or $fields[0] -cne $Branch -or -not $fields[1] -or $fields[1] -eq '.' -or $fields[2] -notlike 'refs/heads/*') { return }
    $remote = Invoke-InishmoreGitProcess $Git $Root @('remote', 'get-url', '--', $fields[1])
    if ($remote.Code -ne 0 -or -not $remote.Text) { return }
    [pscustomobject]@{ Name = $fields[1]; Ref = $fields[2]; Url = $remote.Text }
}

function Invoke-InishmoreGitUpdate {
    param([string]$Root, [scriptblock]$Progress, [scriptblock]$Confirm, [switch]$Skip)

    if ($Skip) { return New-InishmoreGitResult -Message 'Update check skipped.' }
    $Root = [IO.Path]::GetFullPath($Root)
    if (-not (Test-Path -LiteralPath (Join-Path $Root '.git'))) {
        return New-InishmoreGitResult -Message 'This copy has no Git checkout. Starting it as installed.'
    }
    $git = Join-Path $Root 'git.exe'
    if (-not (Test-Path -LiteralPath $git -PathType Leaf)) {
        return New-InishmoreGitResult -Message 'Portable git.exe is missing beside Start-Inishmore.cmd. Starting the installed copy.'
    }

    $short = ''
    $reviewRef = $null
    $applyStarted = $false
    try {
        $gitDir = Get-InishmoreGitTree $git $Root
        if (-not $gitDir) { return New-InishmoreGitResult -Message 'Git could not verify this project folder. Starting the installed copy.' }
        $before = Get-InishmoreGitCheckout $git $Root $gitDir
        if (-not $before) { return New-InishmoreGitResult -Message 'Git could not read this checkout. Starting the installed copy.' }
        $short = $before.Head.Substring(0, 8)
        if (-not $before.Clean) { return New-InishmoreGitResult $short 'Local files or a Git operation are in progress. Update skipped.' }
        if (-not $before.Branch) { return New-InishmoreGitResult $short 'No branch is checked out. Update skipped.' }
        $upstream = Get-InishmoreGitUpstream $git $Root $before.Branch
        if (-not $upstream) { return New-InishmoreGitResult $short 'This branch has no configured remote upstream. Update skipped.' }

        # Fetch to a private ref so another program's fetch and configured refmaps
        # cannot replace the commit while the user reviews it.
        $reviewRef = 'refs/inishmore-update/' + [Guid]::NewGuid().ToString('N')
        $fetch = Invoke-InishmoreGitProcess $git $Root @('fetch', '--no-tags', '--no-recurse-submodules', '--no-auto-maintenance',
            '--no-write-fetch-head', '--refmap=', '--', $upstream.Name, ($upstream.Ref + ':' + $reviewRef)) `
            -TimeoutMs 10000 -Progress $Progress -Activity 'Checking for updates'
        if ($fetch.Code -ne 0) { return New-InishmoreGitResult $short 'The update source is unavailable. Starting the installed copy.' }

        $target = Invoke-InishmoreGitProcess $git $Root @('rev-parse', '--verify', ($reviewRef + '^{commit}'))
        if ($target.Code -ne 0 -or $target.Text -notmatch '^(?:[0-9a-f]{40}|[0-9a-f]{64})$') {
            return New-InishmoreGitResult $short 'Git could not read the downloaded version. Starting the installed copy.'
        }
        $commits = Invoke-InishmoreGitProcess $git $Root @('rev-list', '--left-right', '--count', ($before.Head + '...' + $target.Text))
        if ($commits.Code -ne 0 -or $commits.Text -notmatch '^(\d+)\s+(\d+)$') {
            return New-InishmoreGitResult $short 'Git could not compare versions. Starting the installed copy.'
        }
        $ahead = [int]$Matches[1]
        $behind = [int]$Matches[2]
        if ($ahead -gt 0 -and $behind -gt 0) { return New-InishmoreGitResult $short 'This branch and its upstream have different changes. Update skipped.' }
        if ($ahead -gt 0) { return New-InishmoreGitResult $short 'This branch has local commits. Update skipped.' }
        if ($behind -eq 0) { return New-InishmoreGitResult $short 'The installed copy is up to date.' }

        $targetShort = $target.Text.Substring(0, 8)
        $branchName = $before.Branch.Substring('refs/heads/'.Length)
        $answer = if ($Confirm) { & $Confirm $branchName $behind $targetShort }
        if ($answer -isnot [bool] -or -not $answer) { return New-InishmoreGitResult $short 'Update declined. Starting the installed copy.' }

        $currentDir = Get-InishmoreGitTree $git $Root
        $current = if ($currentDir -ceq $gitDir) { Get-InishmoreGitCheckout $git $Root $gitDir }
        $configured = if ($current -and $current.Branch -ceq $before.Branch) { Get-InishmoreGitUpstream $git $Root $current.Branch }
        if (-not $current -or -not $current.Clean -or $current.Head -cne $before.Head -or -not $configured -or
            $configured.Name -cne $upstream.Name -or $configured.Ref -cne $upstream.Ref -or $configured.Url -cne $upstream.Url) {
            return New-InishmoreGitResult $short 'The checkout changed while you reviewed the update. Update skipped.'
        }

        $applyStarted = $true
        $merge = Invoke-InishmoreGitProcess $git $Root @('-c', 'submodule.recurse=false', 'merge', '--ff-only', '--no-autostash',
            '--no-overwrite-ignore', $target.Text) -TimeoutMs 60000 -Progress $Progress -Activity 'Applying the approved update'
        $after = Get-InishmoreGitCheckout $git $Root $gitDir
        if ($after -and $after.Clean -and $after.Branch -ceq $before.Branch -and $after.Head -ceq $target.Text) {
            return New-InishmoreGitResult $targetShort 'Update installed.'
        }
        if ($after -and $after.Clean -and $after.Branch -ceq $before.Branch -and $after.Head -ceq $before.Head -and $merge.Code -ne 0) {
            return New-InishmoreGitResult $short 'Git could not apply the update. Starting the installed copy.'
        }
        return New-InishmoreGitResult $short 'The checkout changed during the update. Review it in Git before starting.' $true
    } catch {
        if ($applyStarted) { return New-InishmoreGitResult $short 'Git could not verify the checkout after updating. Review it before starting.' $true }
        return New-InishmoreGitResult $short 'The update check could not finish. Starting the installed copy.'
    } finally {
        if ($reviewRef) {
            # Git may be missing or the worktree may have moved since the check.
            try { [void](Invoke-InishmoreGitProcess $git $Root @('update-ref', '-d', $reviewRef)) } catch {}
        }
    }
}
