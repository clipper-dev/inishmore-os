# Inishmore OS

Deck operations workspace for the Isle of Inishmore.

## Start on Windows

Download the repository ZIP, extract the entire folder to a short local path
on Windows x64 and double-click Start-Inishmore.cmd. The dashboard opens in
your browser. The command window closes when the host confirms startup.
Opening Start-Inishmore.cmd again asks the running launcher to reopen the
dashboard. If the host is stopping, the launcher waits for it to finish.
Double-click the notification area icon to see the host details and LAN
addresses. Closing the host window hides it. Choose Stop host to shut down.
Keep the host on a trusted network.

If startup fails, read the message in the command window before closing it.
The tray bootstrap saves failures to %LOCALAPPDATA%\InishmoreOS\startup.log.
From a command prompt in the installation folder, run
Start-Inishmore.cmd --console --skip-update to try the extracted app directly.
Keep that window open while using the console host.
If a saved update cannot load, the launcher tries the extracted app. After
a successful fallback it sets the failed copy aside and checks main again.

ZIP installs check clipper-dev/inishmore-os main at startup and every five
minutes. Changes to app/ automatically restart the host and briefly interrupt
clients. Refresh open pages after an update. The launcher keeps working offline
using the last successful release under %LOCALAPPDATA%\InishmoreOS\updates.
Use --skip-update to run the extracted app instead. Developer Git
checkouts retain manual review.

The launcher checks main using the bundled Git client. If Git cannot
connect, it tries the GitHub API over HTTPS. For a new release, it
checks file contents against the pinned GitHub tree and reuses matching
files. If GitHub's API or raw file downloads are unavailable, it can
also fetch app/ through Git. A failed transfer leaves the host running.
Overview and the tray show the reason for the last failed check.

If an older launcher cannot fetch its own fix, choose Stop host, save
Inishmore-Offline-Update.cmd beside Start-Inishmore.cmd and run it once.
This version-specific package backs up replaced files and updates the
installed app, launcher and local update cache. It uses the existing
runtime and leaves the database alone. After PASSED, reopen
Start-Inishmore.cmd. For missing runtime files, use the online repair
CMD instead.

To build the offline package from a published commit, check out that
commit and run `python scripts/build-offline-repair.py Inishmore-Offline-Update.cmd`.
It packages the files in HEAD. Keep the generated CMD outside version control.

The single-window upgrade arrives through the normal update check.
On an unmodified 1.1 ZIP installation, the host adds the tray files under
app/launcher and saves the previous CMD as Start-Inishmore.cmd.before-tray.bak.
The host needs write access to the installation folder. Custom commands and
Git worktrees are left alone. No separate launcher executable is required.

Refresh Overview. When it shows Tray update ready, save your work, choose
Stop host in the existing tray menu and reopen Start-Inishmore.cmd once.
Closing the old terminal would interrupt the server. After restarting, the
tray is the only launcher window. A brief CMD flash on startup is normal.

On the host PC, choose Force update in the launcher window, its tray
menu or the update panel at the bottom of Overview on localhost. Save
open work first. This checks main immediately and restarts the host
only if the app has changed. Check the version and Last check time
to confirm the result. Other workstations can view the status.

When upgrading the launcher, refresh Overview. If it says Tray update
ready, choose Stop host in the tray and reopen Start-Inishmore.cmd
once to load the new launcher. The upgrade saves the old stock scripts in
a Before-tray-update folder. It needs write access to the installation.
Custom launchers are left in place.

The host window shows the local updates.log path. Each line records a
timestamp in UTC, the result and revision information. An applied entry
requires a new host to report ready. A rollback restores the previous
app. A failed check leaves it running and retries in five minutes. The
log starts over at 1 MB. An unavailable status means the host cannot
report checks. Check the tray and the installation folder permissions.

Use `.\Start-Inishmore.cmd --console` for the animated terminal display. Press **Q** or **Ctrl+C** to stop it. Add `--skip-update` to skip the check for this launch.

For more detail, see [Operating guide](docs/Operating%20guide.txt).

## Repair or update without starting the app

[Download Fix-Update-Inishmore.cmd](https://github.com/clipper-dev/inishmore-os/raw/refs/heads/main/Fix-Update-Inishmore.cmd) and
save it beside Start-Inishmore.cmd in the extracted installation. If the
host is running, choose Stop host in the tray. Double-click the repair CMD
with internet access and write access to the folder. It works even when
the launcher, Node or Git is broken. It leaves the app stopped.

The CMD checks the installed software and update cache against one GitHub
main revision, including the bundled runtime. It verifies replacements
before installing them and backs up changed files in Before-repair folders.
For many missing files it may fetch a ZIP automatically. It leaves the
database and unrelated files alone. After PASSED, open Start-Inishmore.cmd
when ready. See %LOCALAPPDATA%\InishmoreOS\repair.log for details.

## Shared records and backups

Run **Start-Inishmore.cmd on one host PC** under the same Windows account each time. At the bottom of Overview on that PC, choose **Onboard access**. Test the displayed address in another PC's browser, then use **Save shortcut** to place `Open Inishmore OS.url` on the shared drive. Other PCs can open the shortcut while the host stays awake and the tray is running. Running a separate launcher on each PC can create separate databases.

If the host address changes, save the shortcut again. The ship network and host firewall must allow the host's HTTP port (default 3000). Anyone who can reach the app can read and edit shared records. Restrict access to the trusted ship network. Fire-door work and display preferences remain in each browser.

The first launch creates the shared SQLite database under `%LOCALAPPDATA%\InishmoreOS\data`. If this account has no local Inishmore database and the previous `C:\InishmoreOS\data\inishmore.db` exists, the launcher uses that existing database. Use the path shown in the host window to confirm which one opened.

To use a database at another location, set `INISHMORE_DB_PATH` before launching. Keep the live database on the host's local disk. [SQLite write-ahead logging](https://sqlite.org/wal.html) requires local filesystem coordination. Use a restricted shared folder for completed backups. Do not copy a live database or point multiple launchers at it.

From PowerShell in this folder, make a backup to a fresh filename.

```powershell
.\Start-Inishmore.cmd --backup 'D:\Inishmore-backups\inishmore-2026-11-24.db'
```

Use the same database setting as the running host. In Fire doors, use **Save inspection file** to back up an inspection from the browser.

## Equipment notes and jobs

Select a car deck fan or a mooring drum under **Equipment**. Use **Add note**
or **Edit notes** for the shared ship directory notes. **New job** files a job
in the chosen Chief’s Log Book tab. Open its title to edit it in the log.
Each winch position keeps its own history even if the rope changes.

## Outstanding jobs and equipment notes

On the fire plan, winches, fans and drencher system an amber exclamation
mark identifies outstanding jobs and a blue note marks shared equipment
notes. Expand **items with work** to jump to a marked item. The fire plan
also marks deck tabs. Completed jobs stay in history. Archived books and
tabs are excluded until restored. Markers refresh on save, on return to
the page and every 30 seconds while visible. A connection error is shown
if the host cannot provide a current summary.

Open **Crew & safety → Drencher system** for numbered sections, pumps,
controls, the grouped section valves and water curtains. The same deck
callouts own the notes and jobs in both views. The diagram shows the
order of sections only. It cannot establish plumbing, actuation or coverage.

## Ship plans

Open **Ship plans** to switch between 11 decks, the double bottom, both
profiles and the bow. Select a point to add equipment or a location. Use
**Edit & notes** on an item to add shared notes and **New job** to prepare
a linked diary entry. The 2022 general arrangement is a reference drawing.
Confirm the location and identity of safety equipment against the approved
onboard LSA/FFE plans before relying on any markers.

Choose **Fire & safety** for the post-scrubber fire plan dated 31 January
2023. The 11 deck SVGs trace the scanned sheet and include its surrounding
callouts. **Original PDF** opens the selected source, including the fire
symbol legend. Fine details and lettering may be lost in tracing.

In Pin mode, click a safety symbol or choose it in **Find equipment**.
**Show targets** outlines the mapped areas. **Add note** saves shared
equipment notes. **New job** creates a linked job in the Chief’s Log Book.
A callout showing several items has one shared history. Check the original
plan and verify the identity and quantity onboard before recording work.

The fire SVGs use locally traced graphics from IMO
[A.952(23)](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/AssemblyDocuments/A.952%2823%29.pdf)
and [A.1116(30)](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/AssemblyDocuments/A.1116%2830%29.pdf).
Some use vessel-specific qualifiers, including pump type and extinguisher charge.
The ship's original symbols remain where the tables lack an unambiguous
equivalent, including horns, alarm bells, water mist points and dampers of
unspecified class. Check the original PDF and approved onboard documentation.
The downloaded SVG embeds its own graphics. Live work indicators are shown
in the app only.

The symbol register in `app/web/data/plans/fire-symbols.js` uses coordinates
relative to the full fire sheet. A reference such as D7-091 identifies a
callout in the app. It carries no serial number or surveyed position.
Preserve existing references and shared directory keys across revisions,
including corrections to a symbol’s bounds. Allocate new references for
new callouts. Renumbering can attach existing notes or jobs to the wrong item.

Use Line, Arc, Polygon and Reach circle to compare planning options.
Select a pin first to start a shape from an exact saved position. Each
deck shares its options between both drawings in this browser. Download SVG exports
the visible layout. Hide sketches with the eye to download the base SVG.
See [the operating guide](docs/Operating%20guide.txt) for editing controls.

Position labels use the 1:200 GA scale, with 600 mm frame spacing aft of
frame 13 and forward of frame 199, and 825 mm between them. The per-view
origins and centrelines in `plans/geometry.js` are registered to the SVG
frame ticks. Changing the crops or scale requires recalibration. Measurements
are for planning only. Reach circles ignore obstructions and elevation.

The app serves standalone SVG files. To regenerate them from the bundled
PDF, run `python scripts/export-plans.py` with PyMuPDF 1.26.6, Pillow and
fonttools installed. Run `python scripts/export-fire.py` with PyMuPDF,
NumPy and Node to rebuild the post-scrubber SVGs and `plans/fire-frames.js`.
It runs `node scripts/mark-fire.cjs` to apply the checked-in sign library.
To rebuild that library, run `python scripts/trace-imo.py "A.952(23).pdf" "A.1116(30).pdf"`
using the archive editions above and Potrace 1.16, then run the marking
script again. Each library symbol identifies its resolution, one-based
PDF page and zero-based graphic index. Check the source editions and
image order before updating the hash checks or the mapping.
The larger paper margins in the fire drawings surround the same interactive
GA area. Check frame ticks, centrelines and symbol callouts against the
source after rebuilding. No Python dependencies are needed onboard. Retain the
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
| `app/launcher/` | Tray window, console supervisor and update worker |
| `scripts/` | Git checkout support and development tools |
| `docs/` | Operating guide, interface guidelines and screenshots |
| `reference/` | Original order-calculator spreadsheets |
| `archive/` | Earlier ZIPs and files from the previous distribution layout |
| `tests/` | Workflow checks using isolated databases and browser storage |

Run the checks from PowerShell with `.\runtime\node.exe --test tests`.
