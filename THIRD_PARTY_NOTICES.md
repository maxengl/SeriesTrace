# Third-Party-Komponenten / OSS-Übersicht

Produkt: SeriesTrace – Stand: Version 3.3.0

## 1. Eigener Quellcode

| Datei | Herkunft |
|---|---|
| app.py, csvdata.py, web/index.html, web/style.css, web/js/*.js (util, filters, formula, busy, chart, export, report, detail, calc, sources, tips, main), web/icon.svg, web/icon.ico (inkl. Symbolgrafiken in index.html), tools/beispieldaten_erzeugen.py, start.bat, build_exe.bat, version_info.txt, tests/*, .github/* | Eigenentwicklung, MIT-Lizenz (siehe LICENSE) |

Es sind **keine** Fremdbibliotheken eingebettet (kein JavaScript-Framework, keine
Chart-Bibliothek, keine Web-Fonts, keine CDN-Abrufe, keine pip-Pakete).

## 2. Laufzeitumgebung (nicht Bestandteil der Lieferung bei Variante „start.bat“)

| Komponente | Verwendung | Lizenz | Hinweis |
|---|---|---|---|
| Python ≥ 3.8 (CPython) | Interpreter, Standardbibliothek (http.server, csv, json, re, array, …) | PSF-2.0 | wird vom Kunden selbst installiert |
| Tcl/Tk (über Python-Modul tkinter) | Ordner- und Speichern-Dialog | TCL (BSD-artig) | Teil der Python-Installation unter Windows |
| Microsoft Edge oder Google Chrome | Anzeige der Oberfläche (App-Modus) und PDF-Erzeugung (Headless-Druck) | proprietär / Bestandteil des Betriebssystems | wird nur aufgerufen, nicht verteilt |

## 3. Zusätzlich bei Variante „EXE“ (build_exe.bat, PyInstaller)

Bei Weitergabe des Ordners `dist\SeriesTrace\` werden folgende Komponenten
**mitverteilt** und sind im Clearing zu berücksichtigen:

| Komponente | Lizenz | Hinweis |
|---|---|---|
| CPython-Interpreter und Standardbibliothek (inkl. eingebundener Bibliotheken wie OpenSSL, libffi, zlib, expat, bzip2, xz, sqlite – je nach Python-Version) | PSF-2.0 und jeweilige Lizenzen | Lizenztexte liegen der Python-Installation bei (`LICENSE.txt` im Python-Ordner) |
| Tcl/Tk | TCL-Lizenz (BSD-artig) | |
| PyInstaller-Bootloader | GPL-2.0-or-later **mit Bootloader-Ausnahme** | Die Ausnahme erlaubt die Weitergabe der erzeugten EXE unter beliebiger Lizenz |

PyInstaller selbst ist nur ein Build-Werkzeug und wird nicht verteilt. Die exakt verwendeten
Versionen protokolliert `build_exe.bat` in `dist\SeriesTrace\build-werkzeuge.txt`.

Algorithmen (Hampel-Filter, Savitzky-Golay, PT1, gleitender Mittelwert/Median, Formel-Parser nach dem
Shunting-Yard-Verfahren, lineare Regression) sind
nach Lehrbuchformeln eigenständig implementiert; es wurde kein fremder Quellcode übernommen.

## 4. Nur zur Entwicklung (nicht Bestandteil der Lieferung)

GitHub Actions (`actions/checkout`, `actions/setup-python`, `actions/setup-node`, MIT-Lizenz) werden ausschließlich
für automatische Tests und den EXE-Build auf GitHub verwendet und nicht mitverteilt.

## 5. Datenfluss / Sicherheit

* HTTP-Server bindet ausschließlich an `127.0.0.1`, prüft den Host-Header.
* Keine ausgehenden Netzwerkverbindungen.
* Schreibzugriff nur auf `%APPDATA%\SeriesTrace\` (Einstellungen, Browser-Profil), temporär auf das
  Windows-Temp-Verzeichnis (PDF-Erzeugung)
  und auf die vom Benutzer im Speichern-Dialog gewählte Exportdatei.
