@echo off
rem meto CLI shim for the plugin's skills and agents (cmd.exe and PowerShell).
rem METO_CLI set: run that local build (for example dist\cli\index.js) before a release is published.
rem Otherwise: run the CLI version that matches this plugin through npx.
setlocal
if not defined METO_CLI goto npx
rem A folder is not a file: the "\*" test below is true only for a folder.
if exist "%METO_CLI%\*" goto missing
if exist "%METO_CLI%" goto local
:missing
>&2 echo meto: METO_CLI points at a missing file: %METO_CLI%
exit /b 1
:local
where node >nul 2>nul
if errorlevel 1 goto nonode
node "%METO_CLI%" %*
exit /b %ERRORLEVEL%
:nonode
>&2 echo meto: node not found (needed for METO_CLI)
exit /b 127
:npx
where npx >nul 2>nul
if errorlevel 1 goto nonpx
npx --yes meto-cli@2.0.0 %*
exit /b %ERRORLEVEL%
:nonpx
>&2 echo meto: npx not found (needed for meto-cli@2.0.0)
exit /b 127
