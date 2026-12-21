@echo off
setlocal
cd /d "%~dp0"
"%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ /win32icon:Inishmore.ico /resource:Inishmore.ico /resource:Vessel.png /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Runtime.Serialization.dll /out:"..\Inishmore OS.exe" Launcher.cs
exit /b %errorlevel%
