# SeriesTrace

**Zeitreihen aus CSV-Dateien anzeigen, analysieren und exportieren.**
SeriesTrace liest einen ganzen Ordner mit CSV-Dateien ein, führt gleichnamige Kurven über alle Dateien zusammen
und bietet Zoom, Lineale, Statistik, Filter, Ereigniserkennung (z. B. Grenzwerte), berechnete Kurven, Spektrum,
CSV-Export mit frei definierbarem Tag und PDF-Berichte. Läuft lokal unter Windows – ohne Installation, ohne
Internet, ohne Fremdbibliotheken. Auch Datenmengen im Gigabyte-Bereich lassen sich flüssig bedienen.

*English: SeriesTrace is a lightweight, offline time-series viewer for CSV files (process data, logger exports)
with analysis, interval export and PDF reports. User interface in German. MIT licensed. Developed with AI assistance
(Claude by Anthropic).*

![SeriesTrace](docs/screenshot.png)

[![Tests](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

**Inhalt:** [Download und Start](#download-und-start) · [Schnellstart](#schnellstart--in-zehn-schritten-zur-auswertung) ·
[Maus und Tastatur](#maus-und-tastatur) · [Funktionen im Überblick](#funktionen-im-überblick) ·
[Funktionen im Detail](#funktionen-im-detail) · [Besonderheiten](#besonderheiten) · [Ausblick](#ausblick) ·
[EXE erstellen](#exe-erstellen) · [Entwicklung](#entwicklung) · [Sicherheit](#sicherheit) · [Lizenz](#lizenz)

---

## Download und Start

**EXE (empfohlen):** Unter **[Releases](../../releases)** die Datei `SeriesTrace-VX.Y.Z-windows.zip` herunterladen,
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

**Aus dem Quellcode:** Python 3.11+ installieren (python.org, Option „tcl/tk“ aktiviert lassen), Repository
herunterladen und `start.bat` doppelklicken (oder `python app.py`).

Voraussetzung in beiden Fällen: Microsoft Edge oder Google Chrome (unter Windows 10/11 vorhanden).

Beim Start ist bewusst kein Ordner geöffnet – er wird immer selbst gewählt (der zuletzt verwendete Ordner ist nur
der Startpunkt im Ordnerdialog). Das Laden lässt sich jederzeit mit **Abbrechen** bzw. **Esc** stoppen; der bisherige
Stand bleibt dann erhalten. Beim Schließen des Fensters beendet sich auch der Hintergrundprozess.

**Was SeriesTrace auf dem Rechner ablegt:** keine Installation und **keine Registry-Einträge**. Geschrieben wird nur
- `%APPDATA%\SeriesTrace\settings.json` – Einstellungen (Farben, Filter, Importeinstellungen je Ordner,
  Leistung …),
- `%APPDATA%\SeriesTrace\workspaces\` – gespeicherte Arbeitsstände (nur wenn welche gespeichert werden),
- `%APPDATA%\SeriesTrace\browser-profile\` – eigenes Profil für das App-Fenster von Edge/Chrome,
- `%LOCALAPPDATA%\SeriesTrace\work\` – Arbeitsdatei bei großen Datenmengen; wird beim Beenden gelöscht, Reste
  nach einem Absturz beim nächsten Start,
- kurzzeitig Dateien im Temp-Ordner beim Erzeugen eines PDF-Berichts (werden danach gelöscht),
- sowie Exporte/Berichte/Arbeitsstände an den selbst gewählten Orten.

Zum vollständigen Entfernen genügt es, den Programmordner, `%APPDATA%\SeriesTrace` und `%LOCALAPPDATA%\SeriesTrace` zu löschen. Edge bzw. Chrome
selbst verwalten ihre eigenen Einstellungen wie gewohnt; SeriesTrace ändert daran nichts.

Kommandozeile: `SeriesTrace.exe --folder "D:\Daten" --port 8765 --no-browser` (`--folder` öffnet den Ordner direkt; mit `--no-browser` steht die Adresse samt Sitzungsschlüssel in der Konsole).

---

## Schnellstart – in zehn Schritten zur Auswertung

1. **Ordner öffnen:** Oben links **Ordner wählen…** – alle CSV-Dateien des Ordners werden eingelesen. Format,
   Trennzeichen, Zeitstempel und Zeichenkodierung erkennt SeriesTrace selbst. Passt etwas nicht, korrigiert
   **Dateien** die Importeinstellungen mit Live-Vorschau.
2. **Kurven auswählen:** In der Kurvenliste Kurven ein- und ausblenden; das Suchfeld filtert die Liste,
   „Alle ein/aus“ wirkt auf die gefilterten Kurven. Kurven lassen sich in eigene Diagrammbereiche ziehen.
3. **Zeitraum wählen:** Mit der Uhr-Schaltfläche eine Dauer (z. B. 1 Tag) oder einen Kalenderzeitraum
   (z. B. letzte Woche) wählen, mit den Pfeilen daneben blättern. Die Übersichtsleiste unter dem Diagramm zeigt,
   wo man sich im Gesamtzeitraum befindet.
4. **Zoomen:** Rahmen im Diagramm aufziehen oder Mausrad. **Zurück** bzw. Rücktaste nimmt den letzten Zoom zurück,
   Doppelklick zeigt wieder alles.
5. **Werte ablesen:** Das Lineal folgt der Maus und zeigt Zeitpunkt, Werte aller Kurven und die Quelldatei.
6. **Bereich auswerten:** **Bereich** (Taste A) blendet zwei Lineale A und B ein. Für jede Kurve stehen darunter
   Minimum, Maximum, Mittelwert, Standardabweichung, Start/Ende und mehr – mit einem Klick nach Excel kopierbar.
7. **Eine Kurve genauer ansehen:** **Analyse** (Taste D) öffnet die Seitenleiste: Kennzahlen, Verteilung,
   Dauerlinie, Tagesgang, Spektrum, XY-Vergleich und Ereignisliste für den Bereich A–B bzw. die Ansicht.
8. **Aufbereiten:** **Filter** glättet verrauschte Signale, **Ereignisse** markiert Grenzwertverletzungen oder zu
   schnelle Änderungen, **Formel** berechnet neue Kurven (z. B. `[Vorlauf] - [Rücklauf]`). Das Original bleibt
   immer erhalten.
9. **Ergebnis weitergeben:** **Export** schreibt Rohwerte oder Intervallwerte (z. B. Tagesmittel mit Tagesbeginn
   06:00) als CSV, **Bericht** erzeugt ein PDF mit Diagramm, Kennzahlen, Ereignissen und Tabellen, **Bild** kopiert
   das Diagramm.
10. **Arbeitsstand speichern:** **Arbeitsstand** merkt sich Ordner, Ansicht, Kurven, Filter, Ereignisregeln und
    Formeln – beim nächsten Mal genau dort weitermachen. Mit **Live** werden neue Daten im Ordner laufend
    übernommen.

Beim ersten Start führt eine kurze Einführung durch die Oberfläche (erneut über **?** bzw. **F1**). Fast jedes
Bedienelement erklärt sich, wenn man kurz mit der Maus darauf zeigt.

## Maus und Tastatur

| Aktion | Maus | Tastatur |
|---|---|---|
| Hinein-/Herauszoomen (Zeit) | Mausrad, Rahmen aufziehen | `+` / `-` |
| Nur Y-Achse zoomen | Strg + Mausrad | `Y` (Zoom auf Y begrenzen) |
| Nur X-Achse zoomen | Alt + Mausrad | `X` (Zoom auf X begrenzen) |
| Verschieben | mittlere Maustaste ziehen, Umschalt + Ziehen, waagerechtes Scrollen | `←` / `→` |
| Werkzeug Zoom-Rahmen / Verschieben | Werkzeugleiste | `Z` / `H` |
| Letzten Zoom zurücknehmen | Zurück | Rücktaste, `Strg+Z` |
| Alles anzeigen | Doppelklick ins Diagramm | `Pos1` |
| Bereichsanalyse (Lineale A/B) ein/aus | Bereich | `A` |
| Analyse-Seitenleiste ein/aus | Analyse | `D` |
| Markierung entfernen, Menü schließen, Laden/Export abbrechen | – | `Esc` |
| Hilfe und Einführung | ? | `F1` |
| Vollbild | Vollbild-Schaltfläche | `F11` |

## Funktionen im Überblick

| Bereich | Funktionen |
|---|---|
| **Einlesen** | ganzer Ordner (optional mit Unterordnern), Spalten- und Langformat, Zeitspalten am Inhalt erkannt, Kodierung automatisch, Dateien ausschließen/filtern, Aktualisieren, Live-Ansicht |
| **Diagramm** | Zoom/Verschieben, Zeiträume und Kalender, Übersichtsleiste, mehrere Diagrammbereiche, Y je Kurve oder gemeinsam, Lücken/Stufen/Messpunkte, Bild kopieren/speichern |
| **Ablesen & Bereich** | Lineal mit Quelldatei, Bereichsanalyse A–B mit Statistik je Kurve, Kopieren nach Excel |
| **Kennzahlen** | Anzahl, Min/Max mit Zeitpunkt, Mittelwert, zeitgewichteter Mittelwert, Median, Perzentile (P5–P95), IQR, Standardabweichung, Variationskoeffizient, Integral, Verfügbarkeit, Start/Ende/Δ |
| **Auswertungen** | Verteilung, Dauerlinie (zeitgewichtet), Tagesgang mit frei wählbarem Tagesbeginn, Spektrum (FFT) mit stärksten Perioden, XY-Vergleich mit Ausgleichsgerade und R² |
| **Signalaufbereitung** | Ausreißer (Hampel), gleitender Mittelwert/Median, Tiefpass PT1 (auch ohne Zeitverzug), Savitzky-Golay |
| **Ereignisse** | Grenzwerte, Abweichung von Sollwert/gleitendem Mittel/anderer Kurve, schnelle Änderung; Mindestdauer, Zusammenfassen, Ereignisliste mit Sprung zur Stelle |
| **Formeln** | berechnete Kurven aus beliebigen Kurven mit + − × ÷ ^, Vergleichen und Funktionen (abs, sqrt, ln, log10, exp, round, min, max, if …) |
| **Export** | CSV mit Roh- oder Intervallwerten (Minute bis Jahr), frei wählbarer Tages-/Wochen-/Jahresbeginn, Kennzahl je Kurve (Mittel, Menge, Zählerdifferenz, Laufzeit, Schaltspiele …), Datenqualität, Exportprofile |
| **Bericht** | PDF A4 hoch/quer mit Diagramm, Kennzahlen, Ereignissen, Intervalltabelle und Auswertungen je Kurve |
| **Arbeitsstand** | kompletten Stand speichern und mit Vorschau wieder öffnen |
| **Große Datenmengen** | Detailstufen fürs Zeichnen, Arbeitsdatei, blockweise exakte Berechnung, optional mehrere Prozessorkerne |

---

## Funktionen im Detail

### Daten
- **Ordner wählen:** Alle `*.csv` des Ordners (optional mit Unterordnern) werden eingelesen.
  Kurven mit gleichem Namen werden über alle Dateien zusammengeführt – zeitlich aufeinanderfolgend,
  überlappend oder in unterschiedlicher Spaltenreihenfolge.
- **Aktualisieren:** liest neue und geänderte Dateien ein; unveränderte werden nicht erneut gelesen.
- **Dateien & Import:** Übersicht aller Dateien mit Zeilen, Kurven, Kodierung und Format; einzelne Dateien
  ausschließen (alle an/aus im Spaltenkopf, mehrere Zeilen markieren mit Strg/Umschalt und „Markierte an/aus“), Dateifilter (z. B. `*_2026*.csv`), Importeinstellungen (Kodierung, Trennzeichen, Dezimalzeichen,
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


### Diagramm
- Kompakte Werkzeugleiste in einer Zeile: Zoom-Rahmen / Verschieben, Zoom begrenzt auf **XY, X oder Y**, Zurück,
  Alles anzeigen, Y-Zoom zurücksetzen. In schmalen Fenstern bleiben nur die Symbole (Tooltips erklären sie).
- **Zeit:** Die Uhr-Schaltfläche zeigt die Anzeigedauer. Aufgeklappt: **Zeitraum** (von/bis eingeben, dazu der gesamte
  Datenzeitraum), **Dauer** (15 Minuten … 1 Jahr, Alle Daten) und **Kalender** (Heute, Gestern, diese/letzte Woche,
  dieser/letzter Monat, dieses/letztes Jahr – Tages-, Wochen- und Jahresbeginn wie im Exportdialog). Gibt es keine
  Daten von heute, beziehen sich die Kalenderangaben auf das Ende der Daten; Zeiträume ohne Daten sind ausgegraut.
  Daneben blättern und an Anfang/Ende springen.
  Der angezeigte Zeitraum steht zusätzlich oben rechts im Diagramm – auch im Vollbild und im exportierten Bild.
- **Übersichtsleiste** unter dem Diagramm: der gesamte Zeitraum im Kleinformat, der angezeigte Ausschnitt als Rahmen.
  Rahmen ziehen verschiebt, Ränder ziehen vergrößert/verkleinert, Klick daneben springt dorthin, Mausrad zoomt.
- Werteachse je Kurve oder gemeinsam. Bei „Y je Kurve“ ist die Skala der ausgewählten Kurve beschriftet; der schmale
  Farbbalken an der Y-Achse hat deren Farbe (Kurve wechseln: Klick auf ihren Namen in der Legende). Bei gemeinsamer
  Achse ist der Balken grau. Ein Tooltip über der Achse erklärt das. **Y-Skalierung:** automatisch (passt sich nach jedem Zoomen dem sichtbaren
  Ausschnitt an), Gesamtbereich (Min–Max aller Daten, bleibt beim Zoomen stehen) oder feste Werte (Minimum/Maximum
  je Kurve bzw. für die gemeinsame Achse eingeben, leere Felder automatisch).
- **Diagrammbereiche:** mehrere Diagramme untereinander mit gemeinsamer Zeitachse – z. B. Temperaturen oben, Drücke
  darunter. Eine Kurve aus der Legende ins Diagramm ziehen: auf einen Bereich (dorthin verschieben) oder auf den
  unteren Streifen „Neuer Diagrammbereich“. Über das Augen-Menü: „Alle Kurven in einem Bereich“ oder „Jede Kurve in
  eigenem Bereich“. Jeder Bereich hat seine Y-Achse; Zoom, Lineal und Bereichsanalyse wirken über alle Bereiche, der
  Y-Zoom (Strg+Mausrad, Zoom-Rahmen) nur im Bereich unter der Maus. Die Aufteilung wird je Kurvenname gespeichert.
- Darstellung mit Lücken, Stufen, Messpunkten.
- Große Datenmengen werden pro Bildpunkt auf Min/Max reduziert – Spitzen gehen nicht verloren (siehe Detailstufen).
- **Animationen:** weiches Zoomen und Springen (Dauer, Kalender, Zurück, Alles anzeigen, Übersichtsleiste, Zoom-Rahmen),
  Einzeichnen der Kurven nach dem Laden, Überblenden beim Ein-/Ausblenden, sanft öffnende Menüs und Dialoge.
  Einstellung (Einstellungen → Anzeige): **automatisch (System)**, an oder aus. Automatisch richtet sich nach der
  Windows-Einstellung „Animationseffekte“ und bleibt aus, wenn keine Grafikkarte genutzt wird (z. B. Remotedesktop)
  oder das Zeichnen zu lange dauert. Mausrad und Ziehen reagieren immer sofort.
- **Grafik:** Die Einstellungen zeigen, ob eine Grafikkarte genutzt wird (WebGL/WebGPU, Name des Grafikchips) oder
  nur Software-Darstellung. Gezeichnet wird hardwarebeschleunigt durch den Browser, wenn verfügbar. Gerechnet wird
  bewusst auf dem Prozessor mit 64-Bit-Genauigkeit – Grafikkarten rechnen meist mit 32 Bit, was Statistik und Filter
  verändern würde.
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
- **Spektrum (FFT):** zeigt, welche Periodendauern im Signal stecken – z. B. ein Tagesrhythmus, ein Takt alle 20 min
  oder eine Regelschwingung. Achse als Periodendauer (1 Woche … 1 min …), die stärksten Perioden mit Amplitude in
  der Einheit der Kurve als Tabelle. Verfahren: gleichmäßige Abtastung im Messintervall (Lücken überbrückt und
  gemeldet), Welch-Mittelung mit Hann-Fenster, Trend je Abschnitt entfernt. Auflösung normal/fein, Y-Achse optional
  logarithmisch. Bei vielen Werten im Rechen-Thread (Richtwert: 3 Mio. Werte in unter 1 s).
- **Rechnen im Hintergrund:** Filter, Ereignisse, die Kennzahlen der Bereichsanalyse und der Analyse laufen in einem
  eigenen Rechen-Thread (Web Worker). Das Fenster bleibt dabei bedienbar; eine neue Eingabe (z. B. im Filterdialog)
  bricht die noch laufende Berechnung derselben Kurve ab. Ergebnisse sind identisch mit der Berechnung im Fenster.
- **Ladeanzeige:** Dauert eine Berechnung bei großen Datenmengen etwas länger, erscheint oben ein drehender Kreis mit
  Hinweis, was gerade berechnet wird.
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
  Ereignisse, Intervalltabelle (mit wählbaren Zusatzspalten Minimum, Maximum, Anzahl, Verfügbarkeit und
  Qualitätshinweis; Kennzahl je Kurve und Schwellen wie im CSV-Export), Bemerkung, Seitenzahlen. Unter „Analyse je
  Kurve“ ist jede Auswertung der Analyse einzeln wählbar: Verteilung, Dauerlinie, Tagesgang, Spektrum und XY
  (Partner: die in der Analyse gewählte Kurve, sonst die nächste sichtbare). Das PDF wird von Edge/Chrome
  im Hintergrund erzeugt (keine Zusatzsoftware); alternativ Druckdialog.
- **Arbeitsstand** (`.seriestrace`): Ordner, Ansicht, Y-Skalierung, Kurvenauswahl, Farben, Diagrammbereiche, Filter,
  Ereignisregeln, Formeln, Exporteinstellungen und Live-Ansicht speichern und wieder öffnen.
  - **Speichern:** Name eingeben – der Arbeitsstand liegt dann im SeriesTrace-Ordner. „Speichern unter …“ legt ihn
    als Datei an einem beliebigen Ort ab (z. B. zum Weitergeben).
  - **Öffnen:** Dropdown mit allen gespeicherten Arbeitsständen (neueste oben) oder „Aus Datei …“. Vor dem Öffnen
    zeigt eine **Vorschau** Datenquelle (mit Warnung, falls der Ordner fehlt), Zeitraum, Analysebereich, Live-Ansicht
    und alle Kurven mit Farbe, Diagrammbereich, Filtern und Ereignisregeln.

### Live-Ansicht (CSV-Ordner)
- Schaltfläche **Live** in der Werkzeugleiste: neue Daten werden laufend übernommen – Zeilen, die ein Datenlogger an
  eine Datei anhängt, und neue Dateien im Ordner. Gelesen werden nur die geänderten Dateien, übertragen nur die
  neuen Werte.
- **Folgen:** Die Ansicht behält ihre Dauer und wandert mit den neuesten Daten. Zoomen oder Verschieben pausiert das
  Folgen (Schaltfläche orange, „Live ‖“); ein Klick springt wieder ans Ende. Ein weiterer Klick schaltet aus.
- **Pause/Weiter:** Solange Live an ist, steht daneben ein Knopf ⏸/▶. Pause hält die Ansicht an (neue Werte werden
  weiter eingelesen), Weiter springt zu den neuesten Werten und folgt ihnen wieder.
- Aufklappmenü: Prüfintervall (1–60 s) und „Ansicht folgt den neuesten Daten“.
- Übernommen werden Werte, die neuer sind als die bisher letzten. Wird eine Datei verkürzt/neu geschrieben oder
  erscheint eine neue Kurve, lädt SeriesTrace den Ordner automatisch neu.
- Funktioniert im Arbeitsspeicher- und im Arbeitsdatei-Modus; Filter, Ereignisse und Statistik rechnen mit.

### Sprache und Übersetzung
- Alle Texte der Oberfläche stehen in einer **Textbibliothek**: `web/lang/de.js` (Schlüssel → Text). Programmcode und
  HTML verweisen nur auf die Schlüssel; auch Meldungen des Hintergrundprogramms (Dateidialoge, Fehlermeldungen,
  Formatangaben) kommen aus derselben Datei.
- Neue Sprache: `web/lang/de.js` kopieren (z. B. `en.js`), die Zeile `.de = {` in `.en = {` ändern, die Texte
  übersetzen und in `web/index.html` hinter `lang/de.js` einbinden (`<script src="lang/en.js"></script>`). Die Sprache
  ist dann unter Einstellungen → Anzeige → Sprache wählbar. Fehlende Texte erscheinen auf Deutsch.
- Platzhalter wie `{name}` bleiben unverändert; Texte mit `|` sind Tooltips (Titel|Erklärung|Taste).

### Hinweise
- Zeitstempel werden ohne Zeitzone verarbeitet („wie in der Datei“). Bei der Umstellung auf Winterzeit doppelt
  vorkommende Zeitstempel werden zusammengefasst.
- Zeitbezogene Kennzahlen (Menge, zeitgewichteter Mittelwert, Laufzeit, Dauerlinie) behandeln jeden Messwert als gültig
  bis zum nächsten; bei Lücken > 10 × Messintervall nur für ein Messintervall.

---

## Besonderheiten

- **Allgemeiner CSV-Leser:** nicht auf bestimmte Geräte oder Programme zugeschnitten. Zeitspalten werden am Inhalt
  erkannt, der Kurvenname ist der vollständige Spaltentext. Kurven mit gleichem Namen werden über alle Dateien
  zusammengeführt – auch über Jahre hinweg.
- **Daten bleiben unverändert:** Filter, Formeln und Ereignisse arbeiten neben den Originalwerten; nichts wird in
  die CSV-Dateien zurückgeschrieben. Fehlende Werte werden nie aufgefüllt, sondern als Lücke gezeigt.
- **Exakte Ergebnisse:** gerechnet wird mit 64-Bit-Gleitkommazahlen auf den Originalwerten – auch wenn das Diagramm
  stark verdichtet ist und auch bei sehr großen Bereichen (blockweise, exakt zusammengeführt).
- **Zeitgewichtete Kennzahlen:** Menge, zeitgewichteter Mittelwert, Laufzeit und Dauerlinie berücksichtigen
  unregelmäßige Messabstände; lange Lücken verfälschen das Ergebnis nicht.
- **Frei definierbarer Tag:** Intervalle wie „Betriebstag 06:00–05:59:59“, eigene Wochen- und Jahresanfänge – im
  Export, im Bericht und in der Zeitauswahl.
- **Bedienbar während gerechnet wird:** Berechnungen laufen im Hintergrund, eine Ladeanzeige zeigt den Fortschritt,
  Laden und Export lassen sich jederzeit abbrechen.
- **Ohne Installation und offline:** eine EXE, keine Registry-Einträge, keine Internetverbindung, keine
  Fremdbibliotheken (nur die Python-Standardbibliothek). Stückliste (SBOM) bei jedem Release.
- **Übersetzbar:** alle Texte in einer Textbibliothek.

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
- **Detailstufen fürs Zeichnen:** Zu jeder größeren Kurve werden einmalig Min/Max-Zusammenfassungen in mehreren
  Stufen gebildet (je Stufe vierfach gröber, rund 5 % zusätzlicher Speicher). Beim Zeichnen wird die passende Stufe
  gewählt – der Aufwand hängt dann von der Bildschirmbreite ab, nicht von der Datenmenge. Spitzen bleiben erhalten,
  denn je Bildpunkt zählen Minimum und Maximum. Beim Hineinzoomen werden feinere Stufen und schließlich die
  Originalwerte gezeichnet – es geht keine Genauigkeit verloren. Richtwert: ein Jahr mit 10-s-Werten, 4 Kurven
  (12,6 Mio. Werte) in ca. 3 ms statt 210 ms je Bild. Berechnungen (Analyse, Filter, Export) nutzen immer die
  Originalwerte.
- **Arbeitsdatei für große Datenmengen:** Kleine und mittlere Datenmengen liegen wie bisher vollständig im
  Arbeitsspeicher (am schnellsten). Überschreitet die Gesamtgröße der CSV-Dateien eine Grenze, legt SeriesTrace die
  Werte stattdessen in einer **temporären Arbeitsdatei** ab (eigenes Binärformat, nur Python-Standardbibliothek).
  Das Fenster lädt dann nur den sichtbaren Ausschnitt nach – herausgezoomt als Min/Max-Detailstufen, hineingezoomt
  als Originalwerte. Der Arbeitsspeicher bleibt so weitgehend unabhängig von der Datenmenge.
  - Einstellungen → „Große Datenmengen“: **automatisch** (Standard), immer oder nie; Grenzen **ab Datenmenge**
    (Standard 1 GB) und **ab Anteil freier RAM** (Standard 30 %). Automatisch greift die Arbeitsdatei, sobald eine der
    beiden Grenzen überschritten ist; ein leeres Feld schaltet die jeweilige Grenze ab. Eine Infozeile zeigt, ab
    welcher Datenmenge die Arbeitsdatei gerade verwendet würde. Die Statuszeile nennt nach dem Laden den Modus.
  - Analyse, Bereichsstatistik, Spektrum, Bericht und Export rechnen **mit den Originalwerten** des gewählten
    Bereichs. Die Ergebnisse sind identisch mit dem Arbeitsspeicher-Modus.
  - Passt ein Bereich in den Speicher, werden seine Originalwerte vollständig geladen. Die Grenze richtet sich nach dem
    freien Arbeitsspeicher beim Öffnen des Ordners (8 % davon, 10 bis 40 Mio. Werte je Kurve), damit das
    Programmfenster nicht zu viel Speicher belegt. Sie bleibt für den geladenen Ordner gleich. Die Analyse zeigt
    in der Zeitraumzeile, ob „vollständig geladen“ oder „blockweise“ gerechnet wurde.
  - **Größere Bereiche werden blockweise berechnet** (je 4 Mio. Werte, mit der Einstellung „Mehrere
    Prozessorkerne“ auf mehreren Kernen gleichzeitig) und exakt zusammengeführt. Das Fenster hält dabei nur wenige
    Blöcke gleichzeitig:
    - Kennzahlen und Bereichsstatistik: Anzahl, Minimum/Maximum mit Zeitpunkt, Mittelwert, Standardabweichung,
      zeitgewichteter Mittelwert, Integral, Start-/Endwert.
    - Median und Perzentile: exakt über Werteklassen, die in wenigen Durchläufen eingegrenzt werden.
    - Verteilung und Dauerlinie: Klassen werden je Block gezählt und addiert.
    - Ereignisse (Kennzahlen, Liste, Bericht): Jeder Block prüft seine eigenen Werte, Ereignisse über eine
      Blockgrenze hinweg werden zusammengefügt; danach gelten Zusammenfassen und Mindestdauer wie gewohnt. Bei
      „Abweichung von einer anderen Kurve“ wird die Bezugskurve je Block passend dazu geladen.
    - Filter: Jeder Block wird mit Rand (Filterfenster) gelesen, das Ergebnis entspricht dem Filter über die
      ganze Kurve.
    - Export und Intervalltabelle im Bericht: Der Bereich wird in Teilen berechnet, die an Intervallgrenzen enden.
      Beim Export wird jeder Teil sofort in die Datei geschrieben, der gesamte Text liegt nie im Fenster.
    - Export: Ein Fortschrittsbalken im Export-Dialog zeigt, wie weit die Datei ist; „Abbrechen“ hält einen
      laufenden Export an (die angefangene Datei wird gelöscht). Erst wenn die Datei fertig ist, fragt der
      Speichern-Dialog nach dem Ort.
    - Tagesgang: Mittelwert und Spannweite je 15 Minuten werden blockweise addiert (ohne einzelne Tageslinien).
    - Spektrum: aus blockweise gebildeten Mittelwerten auf einem gleichmäßigen Raster (höchstens rund 500 000
      Punkte); lange Perioden wie Tage oder Wochen bleiben sichtbar, sehr kurze Perioden zeigt das Hineinzoomen.
    - Nur der XY-Vergleich braucht alle Wertepaare auf einmal; bei so großen Bereichen erscheint dort der Hinweis,
      den Bereich zu verkleinern.
  - Filter und Ereignisse werden angezeigt, sobald Originalwerte sichtbar sind (beim Hineinzoomen); weit
    herausgezoomt zeigt das Diagramm die ungefilterten Detailstufen.
  - Die Arbeitsdatei liegt unter `%LOCALAPPDATA%\SeriesTrace\work` und wird beim Beenden gelöscht.
  - Richtwert (1,04 GB CSV, 26 Mio. Zeilen, 104 Mio. Werte, Testrechner mit 2 Kernen): Hintergrundprogramm
    höchstens ca. 250 MB statt 1,25 GB, Programmfenster ca. 1,0 statt 2,6 GB; Ladezeit etwa gleich (rund 2 min),
    Kennzahlen identisch. Auch eine einzelne sehr große Datei wird blockweise (je 2 Mio. Zeilen) in die
    Arbeitsdatei geschrieben, der Speicherbedarf beim Einlesen bleibt dadurch begrenzt. Mit der Einstellung
    „Mehrere Prozessorkerne“ lesen auch hier mehrere Prozesse gleichzeitig; jeder fertige Block (ca. 32 MB) geht
    sofort in die Arbeitsdatei.

### Mehrere Prozessorkerne (optional)
Unter **Einstellungen** (Zahnrad oben rechts, dort auch Nachkommastellen und Animationen) lässt sich die Arbeit auf mehrere Kerne
verteilen – **standardmäßig aus**.
- **Anzahl Kerne:** leer = automatisch die Hälfte der Kerne; eine eingegebene Zahl wird so begrenzt, dass immer
  mindestens ein Kern frei bleibt. Der Dialog zeigt die Kerne des Rechners, den freien Arbeitsspeicher und wie viele
  Kerne tatsächlich genutzt werden.
- **Berechnungen:** Statt einem Rechen-Thread arbeiten so viele, wie Kerne genutzt werden – je Kurve einer. Filter und
  Ereignisse mehrerer Kurven (z. B. nach dem Laden oder beim Öffnen eines Arbeitsstands) und die Kennzahlen der
  Bereichsanalyse laufen dann gleichzeitig. Sehr große Bereiche einer Kurve (Arbeitsdatei) werden in Blöcke geteilt,
  die auf mehreren Threads gleichzeitig berechnet werden (siehe „Arbeitsdatei für große Datenmengen“).
- **Einlesen:** Große Dateien (ab 16 MB) werden an Zeilengrenzen in Blöcke geteilt und von Hilfsprozessen gleichzeitig
  gelesen; das Ergebnis ist identisch mit dem Einlesen auf einem Kern. Die Hilfsprozesse laufen mit niedriger
  Priorität und nur während des Ladens. Reicht der freie Arbeitsspeicher nicht, oder lässt sich eine Datei nicht
  sicher aufteilen (z. B. Zeilenumbrüche in Anführungszeichen, UTF-32), wird automatisch auf einem Kern gelesen.
  In **Dateien & Import** steht beim Format, wie die Datei gelesen wurde (z. B. „parallel gelesen (4 Prozesse)“).
- **Viele Dateien:** Kleinere Dateien (unter 16 MB) werden ganz, aber mehrere gleichzeitig gelesen – je Hilfsprozess
  eine Datei. Das beschleunigt z. B. Ordner mit vielen Tagesdateien; das Ergebnis ist identisch. Im Format steht
  dann „mit anderen Dateien gleichzeitig gelesen“.
- Die Hilfsprozesse sind dieselbe `SeriesTrace.exe` mit den Rechten des Benutzers – keine Netzwerkverbindung, keine
  Administratorrechte. Manche Virenscanner werten neue Prozesse einer unsignierten EXE als auffällig. Rechen-Threads
  laufen innerhalb des App-Fensters und starten keine eigenen Prozesse.
- Arbeitsspeicher: Während ein Rechen-Thread eine Kurve bearbeitet, hält er vorübergehend eine Kopie ihrer Werte.

---

## Ausblick

Bis einschließlich Version 3.x liest SeriesTrace ausschließlich CSV-Dateien.

**V3.10 – weitere Analysefunktionen** (geplant, in drei Paketen):
- **Paket A:** Formelfunktionen für Ableitung, laufendes Integral und zeitliche Verschiebung; Normierung der
  Anzeige (Z-Score, Min–Max, Start = 0 %); Ereignisregeln „eingefrorener Wert“ und „Datenlücke“ mit Markierung im
  Diagramm; Kennzahlen P1, P99 und MAD; Hochpass-Filter; Bereichsstatistik als Markdown/JSON exportieren.
- **Paket B:** Autokorrelation; Zeitversatz zwischen zwei Kurven finden (Kreuzkorrelation) und Kurve testweise
  verschieben; Vergleich zweier Zeitfenster (A/B); Dichtedarstellung im XY-Vergleich.
- **Paket C:** Spektrogramm (Spektrum über die Zeit); Erkennung von Sprüngen und Niveauwechseln; gewichtete
  Dauerlinie; Hinweis auf mehrere Häufungen in der Verteilung.

Auch die neuen Funktionen sollen bei sehr großen Bereichen funktionieren – blockweise oder mit klarem Hinweis.

**V4.0:** Anbindung von Zeitreihendatenbanken (z. B. InfluxDB), Dashboard mit Kennzahlen, Schwellwert-Überwachung
und Vergleichen zwischen Messstellen sowie Berichtsvorlagen.
- Zuerst InfluxDB 2.x/3.x, später weitere Zeitreihendatenbanken mit HTTP-Schnittstelle (z. B. QuestDB,
  VictoriaMetrics). Angebunden nur über die Python-Standardbibliothek – keine zusätzlichen Fremdbibliotheken.
- Verbindungsdialog mit Verbindungstest, Kurvenliste mit Suche und Auswahl, Live-Ansicht und Arbeitsstände wie bei
  CSV. Die Datenbank verdichtet selbst, das Fenster lädt nur den sichtbaren Ausschnitt (gleiche Schnittstelle wie
  die Arbeitsdatei).
- Zugangsdaten werden in der Windows-Anmeldeinformationsverwaltung gespeichert, nie in Arbeitsständen und nie im
  Programmfenster; Verbindungen nur verschlüsselt mit Zertifikatsprüfung, empfohlen mit Nur-Lese-Zugang.
- Dashboard: Kacheln mit Kennzahlen und Verlauf, Vergleich mit dem Vorzeitraum, Schwellwert-Überwachung,
  Vergleich zwischen Messstellen. Berichtsvorlagen für Tag, Woche und Monat, auch wiederkehrend.

**Langfristig (V5.0):** Betrieb als Webserver: SeriesTrace auf einem eigenen Server bereitstellen, mit Anmeldung,
Anzeige auch auf Smartphone und Tablet und eigenen Daten je Benutzer.

---

## EXE erstellen
**Automatisch (GitHub):** Versions-Tag setzen – `git tag V3.9.1 && git push origin V3.9.1`. GitHub Actions testet,
baut die EXE und legt ein Release mit ZIP-Datei an (`.github/workflows/release.yml`).

**Lokal:**
1. Auf einem Build-Rechner mit einer aktuell gepflegten Python-Version (Bugfix-Phase, derzeit 3.14) `build_exe.bat` ausführen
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
node --test tests/formula.test.js tests/filters.test.js tests/safety.test.js tests/spectrum.test.js tests/blockstats.test.js
```
Kommentare im Programmcode sind englisch; Texte der Oberfläche stehen ausschließlich in `web/lang/de.js`.
Hinweise zum Mitwirken: `CONTRIBUTING.md`, Änderungen: `CHANGELOG.md`, Sicherheit: `SECURITY.md`.

## Aufbau

```
app.py              lokaler HTTP-Server, Datei-Dialoge (tkinter), PDF-Druck, App-Fenster, Arbeitsstände
store.py            Arbeitsdatei für große Datenmengen (Binärdateien, Detailstufen, Ausschnitte)
texts.py            Textbibliothek für das Hintergrundprogramm (liest web/lang/<Sprache>.js)
parallel.py         optionales Einlesen auf mehreren Kernen (Blockaufteilung, Hilfsprozesse, Priorität)
csvdata.py          Datenquelle CSV-Ordner: Kodierung, Formaterkennung, Zeitstempel-Parser, zeilenweises
                    Einlesen, Zusammenführen, gemeinsame Zeitachsen, Live-Abfrage (angehängte Daten)
web/lang/de.js      Textbibliothek (alle Texte der Oberfläche, Vorlage für Übersetzungen)
web/js/i18n.js      Texte einsetzen (T('Schlüssel'), data-i18n-Attribute), Sprachwahl
web/index.html      Oberfläche, web/style.css Gestaltung
web/js/util.js      Formatierung, Hilfsfunktionen
web/js/filters.js   Signalfilter, Ereignisregeln, Statistik, Spektrum (FFT)
web/js/formula.js   Formel-Parser für berechnete Kurven (ohne eval)
web/js/lod.js       Detailstufen (Min/Max-Pyramide) für schnelles Zeichnen großer Kurven
web/js/motion.js    Grafik-Erkennung und Animationen
web/js/chart.js     Diagramm (Canvas), Diagrammbereiche, Zoom, Y-Skalierung, Lineale, Bild
web/js/navigator.js Übersichtsleiste unter dem Diagramm
web/js/export.js    CSV-Export, Kennzahlen je Intervall, Datenqualität, Exportprofile
web/js/report.js    PDF-Bericht
web/js/detail.js    Analyse-Seitenleiste, Filter- und Ereignisdialog
web/js/compute.js   Rechen-Threads verwalten (Anzahl, Warteschlange, Abbrechen)
web/js/compute-worker.js  Rechen-Thread: Filter, Ereignisse, Statistik, Spektrum im Hintergrund
web/js/calc.js      Berechnete Kurven
web/js/sources.js   Dateien & Import
web/js/tips.js      Tooltips, Einführung, Hilfe, Hinweismeldungen
web/js/lazy.js      Kurven in der Arbeitsdatei: Ausschnitte nachladen, Originalwerte für Berechnungen
web/js/blockstats.js  Blockweise Berechnung sehr großer Bereiche (mehrere Kerne, exakt zusammengeführt)
web/js/live.js      Live-Ansicht (neue Daten übernehmen, Folgen)
web/js/workspace.js Arbeitsstände: Dialog mit Vorschau, Speichern/Öffnen
web/js/main.js      Laden, Legende, Bereichsanalyse, Werkzeugleiste, Einstellungen, Start
web/js/busy.js      Ladeanzeige mit Fortschritt
tests/              automatische Tests (Python unittest, Node test runner)
tools/beispieldaten_erzeugen.py   Testdaten erzeugen
tools/testdaten_erzeugen.bat      CSV-Testdaten für Windows-Tests (klein bis sehr groß, Live-Datei; ohne Zusatzsoftware)
tools/make_sbom.py  Stückliste (SBOM) aus dem gebauten Programmordner erzeugen
beispieldaten/      Beispieldateien zum Ausprobieren
```

### Schnittstelle
API (nur lokal, `127.0.0.1`, jede Anfrage mit Sitzungsschlüssel – siehe „Sicherheit“):
- `GET /api/settings`, `/api/info`, `/api/progress` (Ladefortschritt)
- `GET /api/series?id=N&part=t|v|tv[&from=i]` – binär: uint32 n, 4 Byte Füllung, dann n × float64 Zeit [ms] und/oder Wert
- `GET /api/window?id=N&t0=…&t1=…&px=…` / `/api/raw?id=N&t0=…&t1=…` – Arbeitsdatei: Ausschnitt (Rohwerte oder
  Min/Max-Hüllkurve) bzw. Originalwerte; binär: uint32 n, uint32 Art, float64 Abschnittsbreite, n × Zeit, n × Wert.
  Ist der Bereich zu groß zum Laden, antwortet `/api/raw` mit JSON `{"error": "too_many", "count", "limit"}`
- `GET /api/count?id=N&t0=…&t1=…` – Indexbereich eines Zeitbereichs, Ladegrenze und Blockgröße
- `GET /api/block?id=N&i0=…&i1=…&m=…` – Block für blockweise Berechnungen (mit Rand m [ms] und je einem Nachbarwert);
  binär: uint32 n, uint32 Blockanfang, uint32 Blockende, 4 Byte Füllung, n × Zeit, n × Wert
- `GET /api/ws/list`, `POST /api/ws/read|save|delete` – Arbeitsstände im SeriesTrace-Ordner
- `POST /api/live` – Live-Ansicht: angehängte Daten übernehmen
- `POST /api/export_part` – großer Export in Teilen: `start` (temporäre Datei im Arbeitsordner), `append`,
  `finish` (Speichern-Dialog, Datei wird an den gewählten Ort verschoben), `discard`
- `POST /api/settings`, `/api/open`, `/api/preview`, `/api/choose_folder`, `/api/open_file`, `/api/save`,
  `/api/pdf_render` + `/api/pdf_save`

## Sicherheit
- **Nur lokal:** Der eingebaute Server ist nur vom eigenen Rechner aus erreichbar (`127.0.0.1`) und prüft Host und
  Herkunft (Origin) jeder Anfrage.
- **Sitzungsschlüssel:** Beim Start wird ein zufälliger Schlüssel erzeugt. Nur das App-Fenster kennt ihn (Adresse und
  Seite); jede Anfrage an die Schnittstelle muss ihn mitschicken. So können fremde Webseiten im Browser keine
  Funktionen von SeriesTrace auslösen (Schutz gegen CSRF). Ein altes Fenster nach einem Neustart zeigt „Dieses
  Fenster ist nicht mehr gültig“.
- **CSV-Export ohne Formel-Risiko:** Texte, die Excel als Formel ausführen würde (beginnend mit `=`, `+`, `-`, `@`),
  bekommen ein führendes Hochkomma – im Export und beim Kopieren der Bereichsanalyse.
- **Stückliste (SBOM):** Jedes Release enthält `sbom.cdx.json` (CycloneDX 1.6, nach BSI TR-03183-2) – im ZIP und als eigene Datei am Release.
  Sie wird **aus dem fertig gebauten Programmordner** erzeugt (`tools/make_sbom.py`): jede ausgelieferte Datei mit
  SHA-256 sowie die mitgelieferten Fremdkomponenten (Python-Laufzeit, OpenSSL, Tcl/Tk, libffi, zlib, Microsoft
  Visual C++ Runtime, PyInstaller-Bootloader …) mit exakter Version, CPE und purl. Damit lässt sich die Auslieferung
  mit Werkzeugen wie OWASP Dependency-Track, Grype oder OSV-Scanner auf bekannte Schwachstellen (CVE) prüfen.
  Komponenten ohne ermittelbare Version stehen als „unbekannt“ darin.
- **Arbeitsdatei und Arbeitsstände:** Die Arbeitsdatei liegt im lokalen Benutzerordner, ist nur für das eigene
  Konto zugänglich und wird beim Beenden gelöscht. Arbeitsstände werden nur unter einfachen Namen im eigenen Ordner
  abgelegt (keine Pfadangaben möglich) und enthalten keine Messwerte und keine Zugangsdaten.
- **Große Exporte:** Die Teile gehen zuerst in eine temporäre Datei im Arbeitsordner, die nur diese Sitzung kennt.
  Erst nach dem Speichern-Dialog wird sie an den gewählten Ort verschoben; beim Abbrechen wird sie gelöscht.
- **Aktuelle Bibliotheken:** Releases werden mit einer Python-Version gebaut, die noch Windows-Builds erhält
  (Bugfix-Phase). Ein neuer Build übernimmt damit automatisch die aktuellen Versionen von Python, OpenSSL usw.
- Schwachstellen bitte vertraulich melden – siehe [`SECURITY.md`](SECURITY.md); dort steht auch, wie mit gefundenen
  Schwachstellen umgegangen wird.

## Lizenz
SeriesTrace steht unter der **MIT-Lizenz** – siehe [`LICENSE`](LICENSE). Kurz gesagt: frei nutzbar, veränderbar und
weitergebbar, auch kommerziell, solange der Lizenzhinweis erhalten bleibt; ohne Gewährleistung.

**Entstehung:** SeriesTrace wurde von Maximilian Engl mit Unterstützung von KI (Claude von Anthropic) entwickelt.
Anforderungen, Gestaltung, Prüfung und Verantwortung liegen beim Autor; Teile des Quellcodes und der Dokumentation
wurden KI-gestützt erstellt.

Fremdkomponenten (nur Laufzeitumgebung bzw. EXE-Build): [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md),
Stückliste (SBOM): liegt jedem Release bei (`sbom.cdx.json`, siehe „Sicherheit“).
