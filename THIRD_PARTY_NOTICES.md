# Third-Party-Komponenten / OSS-Übersicht

Produkt: SeriesTrace – Stand: Version 3.9.1

## 1. Eigener Quellcode

| Datei | Herkunft |
|---|---|
| app.py, csvdata.py, parallel.py, store.py, texts.py, tools/make_sbom.py, web/index.html, web/style.css, web/lang/de.js, web/js/*.js (i18n, util, filters, formula, busy, compute, compute-worker, lod, motion, lazy, blockstats, chart, navigator, export, report, detail, calc, sources, tips, main, workspace, live), web/icon.svg, web/icon.ico (inkl. Symbolgrafiken in index.html), tools/beispieldaten_erzeugen.py, tools/testdaten_erzeugen.bat, start.bat, build_exe.bat, version_info.txt, tests/*, .github/* | Eigenentwicklung, MIT-Lizenz (siehe LICENSE) |

Es sind **keine** Fremdbibliotheken eingebettet (kein JavaScript-Framework, keine
Chart-Bibliothek, keine Web-Fonts, keine CDN-Abrufe, keine pip-Pakete).

## 2. Laufzeitumgebung (nicht Bestandteil der Lieferung bei Variante „start.bat“)

| Komponente | Verwendung | Lizenz | Hinweis |
|---|---|---|---|
| Python ≥ 3.11 (CPython) | Interpreter, Standardbibliothek (http.server, csv, json, re, array, …) | PSF-2.0 | wird vom Kunden selbst installiert |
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

PyInstaller selbst ist nur ein Build-Werkzeug und wird nicht verteilt. Die exakt mitgelieferten Komponenten und
Versionen (inkl. OpenSSL, libffi, zlib, Microsoft Visual C++ Runtime) stehen in der Stückliste `sbom.cdx.json`, die beim
Build aus dem fertigen Programmordner erzeugt wird und jedem Release beiliegt.

Der eigene Quellcode wurde mit Unterstützung von KI (Claude von Anthropic) erstellt; Anforderungen, Prüfung und
Verantwortung liegen beim Autor. Nach den Nutzungsbedingungen von Anthropic stehen etwaige Rechte an den Ergebnissen
dem Nutzer zu; es wurde kein fremder Quellcode bewusst übernommen.

Algorithmen (Hampel-Filter, Savitzky-Golay, PT1, gleitender Mittelwert/Median, Formel-Parser nach dem
Shunting-Yard-Verfahren, lineare Regression) sind
nach Lehrbuchformeln eigenständig implementiert; es wurde kein fremder Quellcode übernommen.

## 4. Nur zur Entwicklung (nicht Bestandteil der Lieferung)

GitHub Actions (`actions/checkout`, `actions/setup-python`, `actions/setup-node`, MIT-Lizenz) werden ausschließlich
für automatische Tests und den EXE-Build auf GitHub verwendet und nicht mitverteilt.

## 5. Datenfluss / Sicherheit

* HTTP-Server bindet ausschließlich an `127.0.0.1`, prüft Host-Header und Origin und verlangt einen
  zufälligen Sitzungsschlüssel je Programmstart.
* Keine ausgehenden Netzwerkverbindungen.
* Schreibzugriff nur auf `%APPDATA%\SeriesTrace\` (Einstellungen, Browser-Profil), temporär auf das
  Windows-Temp-Verzeichnis (PDF-Erzeugung)
  und auf die vom Benutzer im Speichern-Dialog gewählte Exportdatei.
