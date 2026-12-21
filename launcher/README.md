# Inishmore OS launcher

The root EXE is a Windows Forms application targeting .NET Framework 4.5 or later. Run `launcher\Build.cmd` on Windows with the Framework C# compiler to rebuild it from source. The build embeds the icon and the illustration. No compiler is needed on board.

To regenerate the two resources from `app/web/data/mark.svg` and `vessel.svg`, run `node launcher/assets.cjs` before rebuilding. This developer step requires Playwright, Chromium and ImageMagick. Set CHROMIUM_PATH or MAGICK to override the corresponding executable.

The tray app owns a single hidden Node process running `scripts/tray-host.cjs`. Its standard input is the control pipe. A manual update writes `check`, a shutdown closes the pipe. Closing the window hides it. Closing the launcher process shuts down its server. The updater runs separately from the UI so the tray stays responsive. Only the diagnostic `--console` mode uses Windows PowerShell.

Before shipping, launch from a fresh extraction. Verify the icon in Explorer and the tray, open the dashboard, hide and restore the window, check for updates, then stop the host. Check the version and database path in the host window.
