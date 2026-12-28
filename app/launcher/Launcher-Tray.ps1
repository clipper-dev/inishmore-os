function New-InishmoreTray {
    Add-Type -AssemblyName System.Windows.Forms,System.Drawing -ErrorAction Stop
    [Windows.Forms.Application]::EnableVisualStyles()

    $background = [Drawing.Color]::FromArgb(20, 35, 41)
    $foreground = [Drawing.Color]::FromArgb(235, 247, 245)
    $muted = [Drawing.Color]::FromArgb(176, 202, 199)
    $bodyFont = [Drawing.Font]::new('Segoe UI', 10)
    $statusFont = [Drawing.Font]::new('Consolas', 16, [Drawing.FontStyle]::Bold)
    $detailsFont = [Drawing.Font]::new('Consolas', 10)

    $window = [Windows.Forms.Form]::new()
    $window.Text = 'Inishmore OS'
    $window.Icon = [Drawing.Icon]::new((Join-Path $PSScriptRoot 'Inishmore.ico'), 32, 32)
    $window.Size = [Drawing.Size]::new(746, 572)
    $window.MinimumSize = [Drawing.Size]::new(682, 480)
    $window.StartPosition = [Windows.Forms.FormStartPosition]::CenterScreen
    $window.AutoScaleMode = [Windows.Forms.AutoScaleMode]::Font
    $window.Font = $bodyFont
    $window.BackColor = $background
    $window.ForeColor = $foreground

    $layout = [Windows.Forms.TableLayoutPanel]::new()
    $layout.Dock = [Windows.Forms.DockStyle]::Fill
    $layout.Padding = [Windows.Forms.Padding]::new(21, 14, 21, 14)
    $layout.ColumnCount = 1
    $layout.RowCount = 6
    foreach ($height in 136, 24, 34, 52) {
        [void]$layout.RowStyles.Add([Windows.Forms.RowStyle]::new([Windows.Forms.SizeType]::Absolute, $height))
    }
    [void]$layout.RowStyles.Add([Windows.Forms.RowStyle]::new([Windows.Forms.SizeType]::Percent, 100))
    [void]$layout.RowStyles.Add([Windows.Forms.RowStyle]::new([Windows.Forms.SizeType]::Absolute, 51))

    $picture = [Windows.Forms.PictureBox]::new()
    $picture.Dock = [Windows.Forms.DockStyle]::Fill
    $photo = Join-Path $PSScriptRoot '..\web\data\isle-of-inishmore.png'
    if (Test-Path -LiteralPath $photo) {
        # Frame the bottom of the portrait without locking the original file.
        $source = [Drawing.Bitmap]::new($photo)
        try {
            $height = [Math]::Min($source.Height, [int]($source.Width / 5))
            $frame = [Drawing.Rectangle]::new(0, ($source.Height - $height), $source.Width, $height)
            $picture.Image = $source.Clone($frame, $source.PixelFormat)
        } finally { $source.Dispose() }
    } else {
        $picture.Image = [Drawing.Image]::FromFile((Join-Path $PSScriptRoot 'Vessel.png'))
    }
    $picture.SizeMode = [Windows.Forms.PictureBoxSizeMode]::StretchImage
    $picture.AccessibleName = 'Isle of Inishmore'
    $title = [Windows.Forms.Label]::new()
    $title.Text = "Inishmore OS`r`nIsle of Inishmore"
    $title.Font = [Drawing.Font]::new('Segoe UI', 13, [Drawing.FontStyle]::Bold)
    $title.AutoSize = $true
    $title.Location = [Drawing.Point]::new(14, 10)
    $title.ForeColor = [Drawing.Color]::FromArgb(18,45,76)
    $title.BackColor = [Drawing.Color]::Transparent
    $picture.Controls.Add($title)
    $layout.Controls.Add($picture, 0, 0)

    $version = [Windows.Forms.Label]::new()
    $version.Dock = [Windows.Forms.DockStyle]::Fill
    $version.ForeColor = $muted
    $version.TextAlign = [Drawing.ContentAlignment]::MiddleLeft
    $layout.Controls.Add($version, 0, 1)

    $status = [Windows.Forms.Label]::new()
    $status.Dock = [Windows.Forms.DockStyle]::Fill
    $status.Font = $statusFont
    $status.TextAlign = [Drawing.ContentAlignment]::MiddleLeft
    $layout.Controls.Add($status, 0, 2)

    $message = [Windows.Forms.Label]::new()
    $message.Dock = [Windows.Forms.DockStyle]::Fill
    $message.TextAlign = [Drawing.ContentAlignment]::MiddleLeft
    $layout.Controls.Add($message, 0, 3)

    $details = [Windows.Forms.TextBox]::new()
    $details.AccessibleName = 'Host details'
    $details.Dock = [Windows.Forms.DockStyle]::Fill
    $details.Font = $detailsFont
    $details.BackColor = [Drawing.Color]::FromArgb(13, 25, 29)
    $details.ForeColor = $foreground
    $details.Multiline = $true
    $details.ReadOnly = $true
    $details.ScrollBars = [Windows.Forms.ScrollBars]::Vertical
    $layout.Controls.Add($details, 0, 4)

    $actions = [Windows.Forms.FlowLayoutPanel]::new()
    $actions.Dock = [Windows.Forms.DockStyle]::Fill
    $actions.Padding = [Windows.Forms.Padding]::new(0, 8, 0, 0)
    $actions.FlowDirection = [Windows.Forms.FlowDirection]::RightToLeft
    $actions.WrapContents = $false
    $stop = [Windows.Forms.Button]::new()
    $minimize = [Windows.Forms.Button]::new()
    $open = [Windows.Forms.Button]::new()
    $stop.Text = 'Cancel'
    $minimize.Text = 'Minimize to tray'
    $check = [Windows.Forms.Button]::new()
    $check.Text = 'Force update'
    $check.Enabled = $false
    $open.Text = 'Open dashboard'
    $open.Enabled = $false
    foreach ($button in $stop, $minimize, $check, $open) {
        $button.AutoSize = $true
        $button.MinimumSize = [Drawing.Size]::new(112, 33)
        $button.ForeColor = [Drawing.Color]::FromArgb(20, 55, 58)
        $button.BackColor = [Drawing.Color]::FromArgb(234, 242, 241)
        $actions.Controls.Add($button)
    }
    $layout.Controls.Add($actions, 0, 5)
    $window.Controls.Add($layout)

    $menu = [Windows.Forms.ContextMenuStrip]::new()
    $menuOpen = $menu.Items.Add('Open dashboard')
    $menuOpen.Enabled = $false
    $menuShow = $menu.Items.Add('Show host window')
    $menuCheck = $menu.Items.Add('Force update')
    $menuCheck.Enabled = $false
    [void]$menu.Items.Add([Windows.Forms.ToolStripSeparator]::new())
    $menuStop = $menu.Items.Add('Cancel')
    $notify = [Windows.Forms.NotifyIcon]::new()
    $notify.Text = 'Inishmore OS'
    $notify.Icon = $window.Icon
    $notify.ContextMenuStrip = $menu

    $tray = [pscustomobject]@{
        StopRequested = $false
        Window = $window
        ShipImage = $picture.Image
        NotifyIcon = $notify
        Menu = $menu
        MenuOpen = $menuOpen
        MenuStop = $menuStop
        CheckButton = $check
        MenuCheck = $menuCheck
        CheckRequested = $false
        StopButton = $stop
        OpenButton = $open
        VersionLabel = $version
        StatusLabel = $status
        MessageLabel = $message
        DetailsBox = $details
        Fonts = @($bodyFont, $statusFont, $detailsFont, $title.Font)
        Phase = 'Starting'
        Frame = 0
        Url = ''
        RestoreWindow = $null
        Presented = $false
        Closed = $false
    }

    $restore = {
        if ($tray.Closed) { return }
        # Showing a hidden WinForms window can reapply its saved minimized state.
        $tray.Window.Show()
        $tray.Window.WindowState = [Windows.Forms.FormWindowState]::Normal
        $tray.Window.Activate()
    }.GetNewClosure()
    $tray.RestoreWindow = $restore
    $requestStop = {
        if ($tray.Closed -or -not $tray.StopButton.Enabled) { return }
        $tray.StopRequested = $true
        $tray.StopButton.Enabled = $false
        $tray.MenuStop.Enabled = $false
    }.GetNewClosure()
    $openBrowser = {
        if ($tray.Closed -or -not $tray.OpenButton.Enabled) { return }
        try {
            Start-Process -FilePath $tray.Url -ErrorAction Stop
        } catch {
            & $restore
            [void][Windows.Forms.MessageBox]::Show($tray.Window, "Open this address in your browser.`r`n`r`n$($tray.Url)",
                'Inishmore OS', [Windows.Forms.MessageBoxButtons]::OK, [Windows.Forms.MessageBoxIcon]::Information)
        }
    }.GetNewClosure()

    $open.Add_Click($openBrowser)
    $menuOpen.Add_Click($openBrowser)
    $stop.Add_Click($requestStop)
    $menuStop.Add_Click($requestStop)
    $menuShow.Add_Click($restore)
    $requestCheck = {
        if (-not $tray.MenuCheck.Enabled -or $tray.StopRequested) { return }
        $tray.CheckRequested = $true
        $tray.CheckButton.Enabled = $tray.MenuCheck.Enabled = $false
        & $restore
    }.GetNewClosure()
    $check.Add_Click($requestCheck)
    $menuCheck.Add_Click($requestCheck)
    $notify.Add_DoubleClick($restore)
    $minimize.Add_Click({ $tray.Window.WindowState = [Windows.Forms.FormWindowState]::Minimized }.GetNewClosure())
    $window.Add_Resize({
        if ($tray.Window.WindowState -eq [Windows.Forms.FormWindowState]::Minimized) { $tray.Window.Hide() }
    }.GetNewClosure())
    $window.Add_FormClosing({
        param($sender, $eventArgs)
        if ($tray.Closed) { return }
        if ($eventArgs.CloseReason -ne [Windows.Forms.CloseReason]::UserClosing) {
            $tray.StopRequested = $true
            return
        }
        $eventArgs.Cancel = $true
        if ($tray.Phase -in 'Running', 'Starting', 'Git') { $tray.Window.Hide() }
        else { & $requestStop }
    }.GetNewClosure())

    return $tray
}

function Show-InishmoreTrayStatus {
    param(
        [Parameter(Mandatory)]$Tray,
        [Parameter(Mandatory)][ValidateSet('Starting','Git','Running','Error','Existing')][string]$Phase,
        [string]$Version,
        [string]$Message,
        [string[]]$Details,
        [string]$Url
    )
    if ($Tray.Closed) { return }

    $frames = '[=       ]', '[ =      ]', '[  =     ]', '[   =    ]', '[    =   ]', '[     =  ]', '[      = ]', '[       =]', '[      = ]', '[     =  ]', '[    =   ]', '[   =    ]', '[  =     ]', '[ =      ]'
    if ($Tray.Phase -ne $Phase) { $Tray.Frame = 0 }
    $Tray.Phase = $Phase
    $frame = $frames[$Tray.Frame]
    $Tray.Frame = ($Tray.Frame + 1) % $frames.Count

    $label = $Phase.ToUpperInvariant()
    $stopText = 'Cancel'
    $statusColor = [Drawing.Color]::FromArgb(161, 211, 228)
    switch ($Phase) {
        'Git' { $label = 'GIT UPDATE' }
        'Running' {
            $stopText = 'Stop host'
            $statusColor = [Drawing.Color]::FromArgb(155, 232, 194)
        }
        'Existing' {
            $label = 'ALREADY RUNNING'
            $frame = '[========]'
            $stopText = 'Close'
            $statusColor = [Drawing.Color]::FromArgb(155, 232, 194)
        }
        'Error' {
            $frame = '[   !    ]'
            $stopText = 'Close'
            $statusColor = [Drawing.Color]::FromArgb(248, 180, 145)
        }
    }
    $Tray.StatusLabel.Text = "$frame  $label"
    $Tray.StatusLabel.ForeColor = $statusColor
    $Tray.VersionLabel.Text = "Version $Version     |     Copyright $([char]169) Eric Kulbiej"
    $Tray.MessageLabel.Text = $Message
    $detailText = $Details -join "`r`n"
    if ($Tray.DetailsBox.Text -cne $detailText) { $Tray.DetailsBox.Text = $detailText }
    $Tray.NotifyIcon.Text = "Inishmore OS - $label"

    $address = $null
    $canOpen = [Uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$address) -and $address.Scheme -in 'http','https'
    $Tray.Url = if ($canOpen) { $address.AbsoluteUri } else { '' }
    $Tray.OpenButton.Enabled = $Tray.MenuOpen.Enabled = $canOpen
    $Tray.CheckButton.Enabled = $Tray.MenuCheck.Enabled -and -not $Tray.StopRequested
    $Tray.StopButton.Text = $Tray.MenuStop.Text = $stopText
    $Tray.StopButton.Enabled = $Tray.MenuStop.Enabled = -not $Tray.StopRequested -and $Phase -ne 'Git'

    if (-not $Tray.Presented) {
        $Tray.Presented = $true
        $Tray.NotifyIcon.Visible = $true
    }
    # The launcher is already polling the host. Update the display on that same loop.
    [Windows.Forms.Application]::DoEvents()
}

function Confirm-InishmoreTrayUpdate {
    param(
        [Parameter(Mandatory)]$Tray,
        [string]$Branch,
        [int]$Count,
        [string]$Commit
    )
    if ($Tray.Closed -or $Tray.StopRequested) { return $false }
    & $Tray.RestoreWindow
    $updateCount = if ($Count -eq 1) { '1 new commit' } else { "$Count new commits" }
    $prompt = "Git found $updateCount on $Branch.`r`n`r`nLatest commit $Commit`r`n`r`nDownload the update and start Inishmore OS? Choose No to start the current version."
    $choice = [Windows.Forms.MessageBox]::Show($Tray.Window, $prompt, 'Update Inishmore OS',
        [Windows.Forms.MessageBoxButtons]::YesNo, [Windows.Forms.MessageBoxIcon]::Question, [Windows.Forms.MessageBoxDefaultButton]::Button2)
    return $choice -eq [Windows.Forms.DialogResult]::Yes
}

function Close-InishmoreTray {
    param([Parameter(Mandatory)]$Tray)
    if ($Tray.Closed) { return }
    $Tray.Closed = $true
    $Tray.NotifyIcon.Visible = $false
    $Tray.NotifyIcon.Dispose()
    $Tray.Menu.Dispose()
    $Tray.ShipImage.Dispose()
    $Tray.Window.Icon.Dispose()
    $Tray.Window.Dispose()
    foreach ($font in $Tray.Fonts) { $font.Dispose() }
}
