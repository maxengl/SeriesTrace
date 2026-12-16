@echo off
rem SeriesTrace starten (benoetigt Python 3.11 oder neuer)
cd /d "%~dp0"

where pythonw >nul 2>nul
if %errorlevel%==0 (
    start "" pythonw app.py %*
    exit /b
)
where pyw >nul 2>nul
if %errorlevel%==0 (
    start "" pyw -3 app.py %*
    exit /b
)
where python >nul 2>nul
if %errorlevel%==0 (
    python app.py %*
    exit /b
)
echo Python wurde nicht gefunden. Bitte Python 3 installieren (https://www.python.org)
echo oder die EXE-Variante verwenden (siehe README.md).
pause
