# Änderungen

## 3.3.0 – 2026-12-09

- **Behoben:** „Ausreißer entfernen“ (Hampel) konnte das Programm bei großen Datenmengen minutenlang blockieren
  (je Wert wurde das ganze Fenster sortiert). Die robuste Streuung wird jetzt per Binärsuche bestimmt –
  identisches Ergebnis, bei 4,8 Mio. Werten ca. 3 s statt geschätzt rund 50 s
- **Ladeanzeige** (drehender Kreis mit Hinweistext) bei längeren Berechnungen: Filter, Ereignisse, Formeln, Analyse
- **Tooltips** für alle Kennzahlen der Analyse und die Spalten der Bereichsanalyse bzw. Legende
- **Nachkommastellen** einstellbar (Einstellungen → Anzeige: automatisch oder 0–6); berechnete Größen mit einer
  Stelle mehr; Achsen bleiben automatisch
- Analyse sortiert die Werte nur noch, wenn die gewählte Ansicht sie braucht

## 3.2.0 – 2026-12-09

- **Schnelleres Einlesen:** Zeitstempel in festen Formaten werden direkt an festen Stellen gelesen (Datum je Tag nur
  einmal berechnet), gleiche Zeitstempel mehrerer Zeitspalten einer Zeile nur einmal umgerechnet – etwa 2,5-mal
  schneller auf einem Kern (gemessen: 2 Mio. Zeilen UTF-16 von 13 s auf ca. 5 s)
- Einlesen mit **niedriger Priorität**, damit andere Programme Vorrang haben
- **Optional mehrere Prozessorkerne** (Einstellungen → Leistung, standardmäßig aus): große Dateien werden in Blöcke
  geteilt und parallel gelesen; Anzahl Kerne einstellbar (Standard: Hälfte, immer mindestens ein Kern frei),
  Anzeige der tatsächlich genutzten Kerne und des freien Arbeitsspeichers; Rückfall auf einen Kern bei wenig
  Speicher oder nicht teilbaren Dateien; Abbrechen beendet auch die Hilfsprozesse
- Neues Einstellungsfenster (Zahnrad in der Kopfzeile)

## 3.1.0 – 2026-12-09

- **Laden abbrechen:** Schaltfläche „Abbrechen“ (oder Esc) in der Ladeanzeige; der bisherige Stand bleibt erhalten
- Beim Start wird **kein Ordner automatisch geöffnet**; der zuletzt verwendete Ordner ist nur noch Startpunkt im
  Ordnerdialog (Kommandozeile `--folder` öffnet weiterhin direkt)
- Dialoge: Inhalt scrollt, die Schaltflächen bleiben unten sichtbar (u. a. „Dateien & Import“ bei kleinen Fenstern
  oder Skalierung)
- **Neue, kompakte Oberfläche:** Kopfzeile und Diagramm-Werkzeugleiste je in einer Zeile, ruhigere Schaltflächen,
  Segment-Schalter für Werkzeug und Zoomrichtung – die frühere Zeile „Ansicht“ entfällt, das Diagramm wird höher.
  In schmalen Fenstern (oder mit offener Analyse) bleiben nur die Symbole
- **Zeit-Schaltfläche** zeigt die Anzeigedauer; aufgeklappt Zeitraum (von/bis) und Dauer zur Auswahl.
  Der angezeigte Zeitraum steht oben rechts im Diagramm
- Umbenannt: „Detail“ → **Analyse**, „Hervorhebung“ → **Ereignisse** (passend zur Ereignisliste in der Analyse)
- Aktualisieren als Symbol im Pfadfeld
- **Übersichtsleiste** unter dem Diagramm: gesamter Zeitraum im Kleinformat, angezeigter Ausschnitt als Rahmen –
  verschieben, an den Rändern vergrößern/verkleinern, daneben klicken zum Springen, Mausrad zum Zoomen
- **Y-Skalierung wählbar:** automatisch (sichtbarer Ausschnitt), Gesamtbereich (Min–Max aller Daten, bleibt beim
  Zoomen stehen) oder feste Werte je Kurve bzw. für die gemeinsame Achse; wird im Arbeitsstand gespeichert
- **Filter und Hervorhebung** sind getrennte Dialoge; in der Legende je ein eigenes Symbol, die Markierungen
  „Filter“ und „⚠“ öffnen den passenden Dialog
- Lineal-Schaltfläche entfernt: das Lineal folgt der Maus. Ein Sprung aus der Ereignisliste setzt eine Markierung,
  die ein Klick ins Diagramm oder Esc wieder entfernt
- **Dauerlinie** repariert und beschleunigt: ungültige Werte (NaN/∞) brachten sie zum Verschwinden; jetzt werden
  die Zeitanteile in feine Werteklassen einsortiert statt alle Werte zu sortieren (schnell auch bei Millionen Werten),
  bei fehlenden Werten erscheint ein Hinweis
- CSV: Einträge wie `NaN`, `inf` oder `-Infinity` gelten als fehlende Werte

## 3.0.0 – 2026-12-08
Erste öffentliche Version.

- Ordner mit CSV-Dateien einlesen; Kurven mit gleichem Namen werden über alle Dateien zusammengeführt
- Automatische Formaterkennung, Importeinstellungen mit Vorschau, Dateiauswahl und Dateifilter
- Zeitspalten werden am Inhalt erkannt: ein Zeitstempel mit vielen Werten, Zeit/Wert-Paare nebeneinander
  und Mischformen; beliebige Zeilenenden; eine fehlerhafte Datei verhindert nicht mehr das Laden der übrigen
- Eine Datei je Messgröße (Spalten z. B. `Datum,Uhrzeit,Wert`): Kurvenname aus dem Dateinamen, Monatsdateien werden zusammengeführt
- Neutrale Beispieldaten (Durchfluss, Temperatur, Druck, Leistung, Füllstand) und Bildschirmfoto in der README
- README: Hinweis zur Windows-Sicherheitsabfrage bei heruntergeladenen Dateien (ZIP vor dem Entpacken freigeben)
- Ladeanzeige mit Fortschritt in Prozent – auch bei sehr großen Dateien (zeilenweises Einlesen,
  Fortschritt anhand der gelesenen Zeilen, geringer Speicherbedarf)
- Zeichenkodierung wird erkannt und im Dateien-Dialog angezeigt (UTF-8, UTF-16, UTF-32, Windows-1252,
  DOS 850 …) und lässt sich bei Bedarf festlegen
- Geringer Speicherbedarf: Kurven mit gleichen Zeitstempeln teilen sich eine Zeitachse – innerhalb einer Datei
  und über mehrere Dateien hinweg; die Daten selbst bleiben unverändert
- Lineal zeigt, aus welcher Datei ein Wert stammt (ohne zusätzlichen Speicher je Wert)
- Diagramm mit Zoom (XY / X / Y), Zeitspannen, Lineal, Bereichsanalyse
- Filter (Ausreißer, Mittelwert, Median, PT1, Savitzky-Golay), Hervorhebungen, berechnete Kurven
- Detailanalyse: Kennzahlen, Verteilung, Dauerlinie, Tagesgang, XY-Vergleich, Ereignisse
- CSV-Export mit Kennzahl je Kurve, frei wählbarem Tagesbeginn, Datenqualität und Exportprofilen
- PDF-Bericht, Arbeitsstand speichern/öffnen, Tooltips, Einführung und Hilfe
