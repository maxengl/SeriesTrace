@echo off
rem ======================================================================
rem  Erzeugt die EXE-Variante (kein Python auf dem Zielrechner noetig).
rem  Voraussetzung auf dem BUILD-Rechner: aktuelles Python in der Bugfix-Phase, z. B. 3.14 (python.org), und
rem  einmalig Internetzugang fuer "pip install pyinstaller".
rem  Ergebnis: dist\SeriesTrace\SeriesTrace.exe  (ganzen Ordner weitergeben)
rem  Hinweis OSS-Clearing: siehe THIRD_PARTY_NOTICES.md, Abschnitt 3.
rem ======================================================================
cd /d "%~dp0"

if not exist .build-venv (
    python -m venv .build-venv || goto :error
)
call .build-venv\Scripts\activate.bat || goto :error
python -m pip install --upgrade pip >nul
python -m pip install "pyinstaller>=6,<7" || goto :error

pyinstaller --noconfirm --clean --onedir --windowed ^
  --name SeriesTrace ^
  --icon web\icon.ico ^
  --version-file version_info.txt ^
  --add-data "web;web" ^
  --hidden-import parallel --hidden-import store --hidden-import texts ^
  app.py || goto :error

copy /y README.md dist\SeriesTrace\ >nul
copy /y LICENSE dist\SeriesTrace\LICENSE.txt >nul
copy /y THIRD_PARTY_NOTICES.md dist\SeriesTrace\ >nul
python tools\make_sbom.py dist\SeriesTrace --out dist\SeriesTrace\sbom.cdx.json || goto :error
python -m pip freeze > dist\SeriesTrace\build-werkzeuge.txt
python --version >> dist\SeriesTrace\build-werkzeuge.txt

echo.
echo Fertig: dist\SeriesTrace\SeriesTrace.exe
pause
exit /b 0

:error
echo.
echo FEHLER beim Erstellen der EXE.
pause
exit /b 1
