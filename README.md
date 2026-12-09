# SeriesTrace

**Zeitreihen aus CSV-Dateien anzeigen, analysieren und exportieren.**
SeriesTrace liest einen ganzen Ordner mit CSV-Dateien ein, führt gleichnamige Kurven über alle Dateien zusammen
und bietet Zoom, Lineale, Statistik, Filter, Ereigniserkennung (z. B. Grenzwerte), CSV-Export mit frei definierbarem Tag
und PDF-Berichte. Läuft lokal unter Windows – ohne Installation, ohne Internet, ohne Fremdbibliotheken.

*English: SeriesTrace is a lightweight, offline time-series viewer for CSV files (process data, logger exports)
with analysis, interval export and PDF reports. User interface in German. MIT licensed.*

![SeriesTrace](docs/screenshot.png)

[![Tests](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

---

## Download und Start

**EXE (empfohlen):** Unter **[Releases](../../releases)** die Datei `SeriesTrace-vX.Y.Z-windows.zip` herunterladen,
entpacken und `SeriesTrace\SeriesTrace.exe` starten. Keine Installation nötig.

> **Hinweis zur Windows-Sicherheitsabfrage:** Die EXE ist nicht signiert. Windows markiert heruntergeladene
> Dateien deshalb als „von einem anderen Computer“ und SmartScreen kann beim Start warnen. Am einfachsten:
> **vor dem Entpacken** Rechtsklick auf die ZIP-Datei → *Eigenschaften* → Haken bei **Zulassen** → *OK*.
> Danach sind alle entpackten Dateien freigegeben. Alternativ beim ersten Start *Weitere Informationen* →
> *Trotzdem ausführen* wählen oder einen bereits entpackten Ordner per PowerShell freigeben:
>
> ```powershell
> Get-ChildItem "C:\Pfad\zu\SeriesTrace" -Recurse | Unblock-File
> ```

**Aus dem Quellcode:** Python 3.10+ installieren (python.org, Option „tcl/tk“ aktiviert lassen), Repository
herunterladen und `start.bat` doppelklicken (oder `python app.py`).

Voraussetzung in beiden Fällen: Microsoft Edge oder Google Chrome (unter Windows 10/11 vorhanden).

Beim ersten Start erklärt eine kurze Einführung die wichtigsten Funktionen (jederzeit erneut über **?** bzw. **F1**).
Fast jedes Bedienelement erklärt sich, wenn man kurz mit der Maus darauf zeigt.

Beim Start ist bewusst kein Ordner geöffnet – er wird immer selbst gewählt (der zuletzt verwendete Ordner ist nur
der Startpunkt im Ordnerdialog). Das Laden lässt sich jederzeit mit **Abbrechen** bzw. **Esc** stoppen; der bisherige
Stand bleibt dann erhalten. Beim Schließen des Fensters beendet sich auch der Hintergrundprozess.

**Was SeriesTrace auf dem Rechner ablegt:** keine Installation und **keine Registry-Einträge**. Geschrieben wird nur
- `%APPDATA%\SeriesTrace\settings.json` – Einstellungen (Farben, Filter, Importeinstellungen je Ordner,
  Leistung …),
- `%APPDATA%\SeriesTrace\browser-profile\` – eigenes Profil für das App-Fenster von Edge/Chrome,
- kurzzeitig Dateien im Temp-Ordner beim Erzeugen eines PDF-Berichts (werden danach gelöscht),
- sowie Exporte/Berichte/Arbeitsstände an den selbst gewählten Orten.

Zum vollständigen Entfernen genügt es, den Programmordner und `%APPDATA%\SeriesTrace` zu löschen. Edge bzw. Chrome
selbst verwalten ihre eigenen Einstellungen wie gewohnt; SeriesTrace ändert daran nichts.

Kommandozeile: `SeriesTrace.exe --folder "D:\Daten" --port 8765 --no-browser` (`--folder` öffnet den Ordner direkt).

---

## Funktionen

### Daten
- **Ordner wählen:** Alle `*.csv` des Ordners (optional mit Unterordnern) werden eingelesen.
  Kurven mit gleichem Namen werden über alle Dateien zusammengeführt – zeitlich aufeinanderfolgend,
  überlappend oder in unterschiedlicher Spaltenreihenfolge.
- **Aktualisieren:** liest neue und geänderte Dateien ein; unveränderte werden nicht erneut gelesen.
- **Dateien & Import:** Übersicht aller Dateien mit Zeilen, Kurven, Kodierung und Format; einzelne Dateien
  ausschließen, Dateifilter (z. B. `*_2026*.csv`), Importeinstellungen (Kodierung, Trennzeichen, Dezimalzeichen,
  Zeitformat, Zeitspalten, Kurvenname, Zeilen überspringen) mit Live-Vorschau. Widersprüchliche Werte (gleicher
  Zeitstempel, anderer Wert in zwei Dateien) werden gemeldet. Eine fehlerhafte Datei verhindert nicht das Laden der übrigen.
- Automatisch erkannt: Spaltenformat (erste Zeile = Kurvennamen, Einheitenzeile optional, auch ohne Kopfzeile),
  Langformat (je Zeile Name, Zeitstempel, Wert – z. B. `VarName;TimeString;VarValue`), beliebige Zeilenenden, Trennzeichen `; , Tab |`, Dezimalkomma/-punkt,
  gängige Zeitformate. Die Zeichenkodierung (UTF-8, UTF-16, UTF-32, Windows-1252, DOS 850 …) wird erkannt,
  im Dateien-Dialog angezeigt und kann bei Bedarf festgelegt werden.
- **Zeitspalten werden am Inhalt erkannt**, nicht am Spaltennamen – damit passt fast jeder Aufbau:
  ein Zeitstempel und viele Werte (`Zeit;A;B;C`), Zeit/Wert-Paare nebeneinander (`Zeit;A;Zeit;B`),
  Mischformen (`Zeit;A;B;Zeit;C`) sowie Datum und Uhrzeit in getrennten Spalten. Jede Wertespalte gehört zur
  nächsten Zeitspalte links davon; der Kurvenname ist der vollständige Spaltentext.
- **Eine Datei je Messgröße** (z. B. `Datum,Uhrzeit,Wert`): Bei nichtssagenden Spaltennamen
  wie „Wert“ oder „Value“ wird der Dateiname als Kurvenname verwendet, ein angehängtes Datum entfällt –
  `Temperatur Wohnzimmer.202611.csv` und `…202612.csv` ergeben eine durchgehende Kurve „Temperatur Wohnzimmer“.

### Große Dateien und Speicherbedarf
- Dateien werden **zeilenweise** eingelesen – auch Dateien mit mehreren hundert MB. Die Ladeanzeige zeigt den
  Fortschritt in Prozent anhand der gelesenen Zeilen (bei mehreren Dateien nach Dateigröße gewichtet).
- Gespeichert werden nur die Zahlen: 8 Byte je Zeitstempel und 8 Byte je Messwert.
- **Gemeinsame Zeitachsen:** Kurven mit gleichen Zeitstempeln teilen sich eine einzige Zeitachse – innerhalb einer
  Datei (`Zeit;A;B;C`) und über mehrere Dateien hinweg. Kurven mit anderen Zeitpunkten behalten ihre eigene;
  Daten werden dabei nie verändert oder aufgefüllt.
- Zeitstempel in den üblichen festen Formaten (`TT.MM.JJJJ hh:mm:ss`, `JJJJ-MM-TT hh:mm:ss`) werden über einen
  Schnellweg gelesen; gleiche Zeitstempel in mehreren Zeitspalten einer Zeile werden nur einmal umgerechnet.
- Das Einlesen läuft mit **niedriger Priorität** – andere Programme auf dem Rechner haben Vorrang.
- Richtwert: 2 Mio. Zeilen mit zwei Zeit-/Wertpaaren (UTF-16) in ca. 5 s auf einem Kern; 10 Tagesdateien mit je
  10 Messwerten (8,6 Mio. Werte) mit ca. 180 MB Arbeitsspeicher.

### Mehrere Prozessorkerne (optional)
Unter **Einstellungen** (Zahnrad oben rechts, dort auch die Nachkommastellen) lässt sich das Einlesen auf mehrere Kerne verteilen – **standardmäßig
aus**. Große Dateien (ab 16 MB) werden dann an Zeilengrenzen in Blöcke geteilt und von Hilfsprozessen gleichzeitig
gelesen; das Ergebnis ist identisch mit dem Einlesen auf einem Kern.
- **Anzahl Kerne:** leer = automatisch die Hälfte der Kerne; eine eingegebene Zahl wird so begrenzt, dass immer
  mindestens ein Kern frei bleibt. Der Dialog zeigt die Kerne des Rechners, den freien Arbeitsspeicher und wie viele
  Kerne tatsächlich genutzt werden.
- Hilfsprozesse laufen mit niedriger Priorität und nur während des Ladens; danach werden sie beendet.
- Reicht der freie Arbeitsspeicher nicht, oder lässt sich eine Datei nicht sicher aufteilen (z. B. Zeilenumbrüche in
  Anführungszeichen, UTF-32), wird automatisch auf einem Kern gelesen. In **Dateien & Import** steht beim Format,
  wie die Datei gelesen wurde (z. B. „parallel gelesen (4 Prozesse)“).
- Die Hilfsprozesse sind dieselbe `SeriesTrace.exe` mit den Rechten des Benutzers – keine Netzwerkverbindung, keine
  Administratorrechte. Manche Virenscanner werten neue Prozesse einer unsignierten EXE als auffällig.

### Diagramm
- Kompakte Werkzeugleiste in einer Zeile: Zoom-Rahmen / Verschieben, Zoom begrenzt auf **XY, X oder Y**, Zurück,
  Alles anzeigen, Y-Zoom zurücksetzen. In schmalen Fenstern bleiben nur die Symbole (Tooltips erklären sie).
- **Zeit:** Die Uhr-Schaltfläche zeigt die Anzeigedauer. Aufgeklappt: **Zeitraum** (von/bis eingeben, dazu der gesamte
  Datenzeitraum) und **Dauer** (15 Minuten … 1 Jahr, Alle Daten). Daneben blättern und an Anfang/Ende springen.
  Der angezeigte Zeitraum steht zusätzlich oben rechts im Diagramm – auch im Vollbild und im exportierten Bild.
- **Übersichtsleiste** unter dem Diagramm: der gesamte Zeitraum im Kleinformat, der angezeigte Ausschnitt als Rahmen.
  Rahmen ziehen verschiebt, Ränder ziehen vergrößert/verkleinert, Klick daneben springt dorthin, Mausrad zoomt.
- Werteachse je Kurve oder gemeinsam. **Y-Skalierung:** automatisch (passt sich nach jedem Zoomen dem sichtbaren
  Ausschnitt an), Gesamtbereich (Min–Max aller Daten, bleibt beim Zoomen stehen) oder feste Werte (Minimum/Maximum
  je Kurve bzw. für die gemeinsame Achse eingeben, leere Felder automatisch).
- Darstellung mit Lücken, Stufen, Messpunkten.
- Große Datenmengen werden pro Bildpunkt auf Min/Max reduziert – Spitzen gehen nicht verloren.
- Diagramm als Bild kopieren oder als PNG speichern.

### Analyse
- **Lineal:** folgt der Maus und zeigt Zeitstempel und Werte aller Kurven, dazu die Datei, aus der der jeweilige
  Wert stammt. Ein Sprung aus der Ereignisliste setzt eine Markierung (Klick ins Diagramm oder Esc entfernt sie).
- **Bereichsanalyse:** zwei Lineale A/B, Statistik je Kurve (Min/Max mit Zeitpunkt, Mittelwert, Median,
  Standardabweichung, zeitgewichteter Mittelwert, Start/Ende/Δ), nach Excel kopierbar. Jede Spaltenüberschrift
  erklärt per Tooltip, was berechnet wird.
- **Filter je Kurve** (eigener Dialog, in der Legende über das Wellen-Symbol): Ausreißer entfernen (Hampel), gleitender Mittelwert/Median, Tiefpass PT1 (optional ohne Zeitverzug),
  Savitzky-Golay. Das Original bleibt erhalten und wird blass mitgezeichnet. Der Ausreißerfilter berechnet die
  robuste Streuung je Fenster ohne Sortieren und bleibt auch bei Millionen Werten schnell.
- **Ereignisse je Kurve** (eigener Dialog, in der Legende über das Warn-Symbol) – Regeln, die auffällige Abschnitte erkennen und markieren: Grenzwerte, Abweichung von Sollwert / gleitendem Mittelwert / anderer Kurve (% oder absolut),
  schnelle Änderung. Mindestdauer und Zusammenfassen gegen Flattern.
- **Berechnete Kurven (Formel):** z. B. `[Vorlauf] - [Rücklauf]`, `[Spannung] * [Strom] / 1000`,
  `if([Motor] > 0.5; [Durchfluss]; 0)`. Funktionen: abs, sqrt, ln, log10, exp, round, floor, ceil, min, max, if.
- **Analyse** (Seitenleiste je Kurve): Kennzahlen (Perzentile, Variationskoeffizient, Verfügbarkeit, Integral), Verteilung,
  Dauerlinie (zeitgewichtet, schnell auch bei Millionen Werten), Tagesgang (alle Tage übereinander, frei wählbarer Tagesbeginn), XY-Vergleich mit
  Ausgleichsgerade und R², Ereignisliste mit Sprung zur Stelle. Jede Kennzahl erklärt sich per Tooltip.
- **Ladeanzeige:** Dauert eine Berechnung (Filter, Ereignisse, Formel, Analyse) bei großen Datenmengen etwas länger,
  erscheint oben ein drehender Kreis mit Hinweis, was gerade berechnet wird.
- **Nachkommastellen** (Einstellungen → Anzeige): automatisch oder fest 0–6. Gilt für Messwerte in Lineal, Legende,
  Analyse und Bericht; berechnete Größen (Mittelwert, Median, Standardabweichung, Integral …) erhalten eine Stelle
  mehr. Achsenbeschriftung und CSV-Export (eigene Einstellung) bleiben davon unberührt.

### Ergebnisse
- **Export (CSV):** Rohwerte oder Intervallwerte (Minute, 15 Minuten, Stunde, Tag, Woche, Monat, Jahr) –
  nur sinnvolle Auflösungen sind wählbar. Tagesbeginn frei wählbar (z. B. Betriebstag 06:00:00–05:59:59),
  ebenso Wochen- und Jahresbeginn. **Kennzahl je Kurve:** Mittelwert, zeitgewichteter Mittelwert,
  Menge/Integral (z. B. m³/h → m³), Summe, Zählerdifferenz (mit Erkennung von Rücksetzungen), Min, Max,
  erster/letzter Wert, Laufzeit, Schaltspiele, Anzahl. Vorschlag automatisch anhand Einheit und Werten.
  **Datenqualität:** Verfügbarkeit je Intervall, Hinweisspalte (fehlende Daten, eingefrorene Werte), optional
  leer lassen bei zu wenig Daten. **Exportprofile** speichern und wieder laden.
- **Bericht (PDF):** A4 hoch oder quer – Kopf mit Zeitraum und Datenquelle, Diagramm mit Legende, Kennzahlen,
  Ereignisse, Intervalltabelle, Verteilung und Dauerlinie, Bemerkung, Seitenzahlen. Das PDF wird von Edge/Chrome
  im Hintergrund erzeugt (keine Zusatzsoftware); alternativ Druckdialog.
- **Arbeitsstand** (`.seriestrace`): Ordner, Ansicht, Y-Skalierung, Kurvenauswahl, Farben, Filter, Ereignisregeln,
  Formeln und Exporteinstellungen in einer Datei speichern und wieder öffnen.

### Hinweise
- Zeitstempel werden ohne Zeitzone verarbeitet („wie in der Datei“). Bei der Umstellung auf Winterzeit doppelt
  vorkommende Zeitstempel werden zusammengefasst.
- Zeitbezogene Kennzahlen (Menge, zeitgewichteter Mittelwert, Laufzeit, Dauerlinie) behandeln jeden Messwert als gültig
  bis zum nächsten; bei Lücken > 10 × Messintervall nur für ein Messintervall.

---

## EXE erstellen
**Automatisch (GitHub):** Versions-Tag setzen – `git tag v3.3.0 && git push origin v3.3.0`. GitHub Actions testet,
baut die EXE und legt ein Release mit ZIP-Datei an (`.github/workflows/release.yml`).

**Lokal:**
1. Auf einem Build-Rechner mit Python 3.10+ `build_exe.bat` ausführen
   (legt `.build-venv` an, installiert PyInstaller 6).
2. Ergebnis: `dist\SeriesTrace\` – **den ganzen Ordner** weitergeben. README, Lizenz, Third-Party-Notices, SBOM und
   die verwendeten Build-Werkzeugversionen (`build-werkzeuge.txt`) werden mitkopiert.

Die EXE ist nicht signiert; Windows SmartScreen/Virenscanner können beim ersten Start warnen (Freigabe siehe
„Download und Start“). Dauerhaft Abhilfe schafft nur eine Code-Signatur, z. B. über ein Open-Source-Signierprogramm
wie die SignPath Foundation. Firmenname/Copyright der Datei-Eigenschaften: `version_info.txt`.

---

## Entwicklung

Tests (laufen bei jedem Push automatisch, siehe `.github/workflows/ci.yml`):
```
python -m unittest discover -s tests -v
node --test tests/formula.test.js tests/filters.test.js
```
Hinweise zum Mitwirken: `CONTRIBUTING.md`, Änderungen: `CHANGELOG.md`, Sicherheit: `SECURITY.md`.

## Aufbau

```
app.py              lokaler HTTP-Server, Datei-Dialoge (tkinter), PDF-Druck, App-Fenster
parallel.py         optionales Einlesen auf mehreren Kernen (Blockaufteilung, Hilfsprozesse, Priorität)
csvdata.py          Datenquelle CSV-Ordner: Kodierung, Formaterkennung, Zeitstempel-Parser, zeilenweises
                    Einlesen, Zusammenführen, gemeinsame Zeitachsen
web/index.html      Oberfläche, web/style.css Gestaltung
web/js/util.js      Formatierung, Hilfsfunktionen
web/js/filters.js   Signalfilter und Ereignisregeln
web/js/formula.js   Formel-Parser für berechnete Kurven (ohne eval)
web/js/chart.js     Diagramm (Canvas), Zoom, Y-Skalierung, Lineale, Bild
web/js/navigator.js Übersichtsleiste unter dem Diagramm
web/js/export.js    CSV-Export, Kennzahlen je Intervall, Datenqualität, Exportprofile
web/js/report.js    PDF-Bericht
web/js/detail.js    Analyse-Seitenleiste, Filter- und Ereignisdialog
web/js/calc.js      Berechnete Kurven
web/js/sources.js   Dateien & Import
web/js/tips.js      Tooltips, Einführung, Hilfe, Hinweismeldungen
web/js/main.js      Laden, Legende, Bereichsanalyse, Werkzeugleiste, Arbeitsstand, Start
web/js/busy.js      Ladeanzeige mit Fortschritt
tests/              automatische Tests (Python unittest, Node test runner)
tools/beispieldaten_erzeugen.py   Testdaten erzeugen
beispieldaten/      Beispieldateien zum Ausprobieren
```

**Weitere Datenquellen (z. B. Datenbank):** `csvdata.DataSource` definiert die Schnittstelle. Eine neue Quelle
liefert Kurven-Metadaten und Arrays (Zeit in ms, Wert); Diagramm, Analyse und Export bleiben unverändert.
Datenbanktreiber wären Fremdkomponenten und im OSS-Clearing zu berücksichtigen.

API (nur lokal, `127.0.0.1`):
- `GET /api/settings`, `/api/info`, `/api/progress` (Ladefortschritt)
- `GET /api/series?id=N&part=t|v|tv` – binär: uint32 n, 4 Byte Füllung, dann n × float64 Zeit [ms] und/oder Wert
- `POST /api/settings`, `/api/open`, `/api/preview`, `/api/choose_folder`, `/api/open_file`, `/api/save`,
  `/api/pdf_render` + `/api/pdf_save`

## Lizenz
SeriesTrace steht unter der **MIT-Lizenz** – siehe [`LICENSE`](LICENSE). Kurz gesagt: frei nutzbar, veränderbar und
weitergebbar, auch kommerziell, solange der Lizenzhinweis erhalten bleibt; ohne Gewährleistung.

Fremdkomponenten (nur Laufzeitumgebung bzw. EXE-Build): [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md),
Stückliste (SBOM): [`sbom.cdx.json`](sbom.cdx.json).
