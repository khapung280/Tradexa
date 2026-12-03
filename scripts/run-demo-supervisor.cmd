@echo off
set "ROOT=%~dp0.."
cd /d "%ROOT%"
if not exist "%ROOT%\output\demo-collection" mkdir "%ROOT%\output\demo-collection"
"C:\Program Files\nodejs\node.exe" "%ROOT%\node_modules\tsx\dist\cli.mjs" "%ROOT%\scripts\demo-collection-supervisor.ts" >> "%ROOT%\output\demo-collection\supervisor-task.log" 2>&1
exit /b %ERRORLEVEL%
