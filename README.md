# Inishmore OS

Deck operations workspace for the Isle of Inishmore.

## Start on Windows

1. Keep `app`, `runtime` and `scripts` beside **Start-Inishmore.cmd**.
2. Double-click **Start-Inishmore.cmd**. If your Git checkout has an update, choose **Yes** to install it or **No** to start the installed version. The launcher creates the database on first use and opens the dashboard in your default browser.
3. The host window shows the installed version, address and port. Minimize it to the Windows notification area and double-click its icon to restore it. Select **Stop host** to end the session. Other onboard PCs can use the listed **Onboard LAN** addresses.

The usual address on the host is `http://localhost:3000/`. Use the same address each time so that your browser finds its saved fire-door inspections, local drafts and display settings. Keep the service on the trusted onboard network.

For automatic update checks, put the portable `git.exe` beside `Start-Inishmore.cmd` with its required runtime files. The launcher uses that executable and the current branch's configured Git upstream. It offers fast-forward updates on clean checkouts. Extracted folders, missing portable Git and unavailable remotes start the installed version.

Use `.\Start-Inishmore.cmd --console` for the animated terminal display. Press **Q** or **Ctrl+C** to stop it. Add `--skip-update` to skip the check for this launch.

For more detail, see [Operating guide](docs/Operating%20guide.txt).

## Shared records and backups

The first launch creates the shared SQLite database under `%LOCALAPPDATA%\InishmoreOS\data`. If this account has no local Inishmore database and the previous `C:\InishmoreOS\data\inishmore.db` exists, the launcher uses that existing database. Use the path shown in the host window to confirm which one opened.

To use a database at another location, set `INISHMORE_DB_PATH` before launching. Keep the shared database on the host's local disk. All other workstations use the browser to get to it.

From PowerShell in this folder, make a backup to a fresh filename.

```powershell
.\Start-Inishmore.cmd --backup 'D:\Inishmore-backups\inishmore-2026-11-24.db'
```

Use the same database setting as the running host. In Fire doors, use **Save inspection file** to back up an inspection from the browser.

## Project files

| Folder | Contents |
| --- | --- |
| `app/web/` | Dashboard, tool pages, ship drawings and bundled reference files |
| `app/server/` | SQLite storage and tool APIs |
| `runtime/` | Portable Node executable and its license |
| `scripts/` | Windows launcher, Git updater and tray window |
| `docs/` | Operating guide |
| `reference/` | Original order-calculator spreadsheets |
| `archive/` | Earlier ZIPs and files from the previous distribution layout |
| `tests/` | Workflow checks using isolated databases and browser storage |

Run the checks from PowerShell with `.\runtime\node.exe --test tests`.
