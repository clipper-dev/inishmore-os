# Inishmore OS

Deck operations workspace for the Isle of Inishmore.

## Start on Windows

Download the repository ZIP, extract the entire folder to a short local path
on Windows 10 or 11 x64 and double-click Inishmore OS.exe (blue ship icon).
The dashboard opens in your browser. The Windows GUI uses the built-in .NET
Framework and the bundled Node runtime. Start-Inishmore.cmd also starts the
same EXE. Only explicit --console mode uses PowerShell.
Double-click the notification area icon to see the host details and LAN
addresses. Closing the host window hides it. Choose Stop host to shut down.
Keep the host on a trusted network.

ZIP installs check clipper-dev/inishmore-os main at startup and every five
minutes. Changes to app/ automatically restart the host and briefly interrupt
clients. Refresh open pages after an update. The launcher keeps working offline
using the last successful release under %LOCALAPPDATA%\InishmoreOS\updates.
Use --skip-update to run the extracted app instead. Download a new ZIP for
launcher or runtime changes. The GUI checks for changes in a ZIP install.
When the bundled version is newer than main, the launcher keeps it and
continues checking for matching or newer releases. Git worktrees use manual
updates. Use --console in a Git checkout for the Git review prompt.

To upgrade an old launcher, stop the old host and extract the complete ZIP
into a new folder. Keep the configured database path. Preview ZIPs with
updates disabled cannot install this change automatically.

On the host PC, right-click the tray icon and choose Check for updates now.
This runs the same check as the timer and can restart the host. Save open
work first. At the bottom of Overview, check the version, commit link and
last check time. The display refreshes within 15 seconds. A matching app
means the app files match main. A commit outside app/ requires no restart.
After a restart, Reload app refreshes the open dashboard.

Choose View update log in the host window to open updates.log. Each line records a
timestamp in UTC, the result and revision information. An applied entry
requires a new host to report ready. A rollback restores the previous
app. A failed check leaves it running and retries in five minutes. The
log starts over at 1 MB. An unavailable status means the host cannot
report checks. Update the launcher ZIP on the host PC.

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

## Ship plans

Open **Ship plans** to switch between 11 decks, the double bottom, both
profiles and the bow. Select a point to add equipment or a location. Use
**Edit & notes** on an item to add shared notes and **New job** to prepare
a linked diary entry. The 2022 general arrangement is a reference drawing.
Confirm the location and identity of safety equipment against the approved
onboard LSA/FFE plans before relying on any markers.

The app serves standalone SVG files. To regenerate them from the bundled
PDF, run `python scripts/export-plans.py` with PyMuPDF 1.26.6, Pillow and
fonttools installed. No Python dependencies are needed onboard. Retain the
section IDs, original crop origins and viewBox dimensions when editing
drawings so saved pins keep their positions.

## Interface design

See the [interface guide and screenshots](docs/UI.md) before changing a screen. It covers navigation, shared styles, accessibility, print and browser checks.

## Project files

| Folder | Contents |
| --- | --- |
| `app/web/` | Dashboard, tool pages, ship drawings and bundled reference files |
| `app/server/` | SQLite storage and tool APIs |
| `runtime/` | Node 26.13.1 with npm and MinGit 2.56.1.2 x64 |
| `launcher/` | Windows GUI source, icon, ship illustration and build instructions |
| `scripts/` | Tray supervisor, Git updater and console mode |
| `docs/` | Operating guide, interface guidelines and screenshots |
| `reference/` | Original order-calculator spreadsheets |
| `archive/` | Earlier ZIPs and files from the previous distribution layout |
| `tests/` | Workflow checks using isolated databases and browser storage |

Run the checks from PowerShell with `.\runtime\node.exe --test tests`.
