# Änderungen

## 3.0.0 – 2026-12-08
Erste öffentliche Version.

- Ordner mit CSV-Dateien einlesen; Kurven mit gleichem Namen werden über alle Dateien zusammengeführt
- Automatische Formaterkennung, Importeinstellungen mit Vorschau, Dateiauswahl und Dateifilter
- Zeitspalten werden am Inhalt erkannt: ein Zeitstempel mit vielen Werten, Zeit/Wert-Paare nebeneinander
  und Mischformen; beliebige Zeilenenden; eine fehlerhafte Datei verhindert nicht mehr das Laden der übrigen
- Eine Datei je Messgröße (Spalten z. B. `Datum,Uhrzeit,Wert`): Kurvenname aus dem Dateinamen, Monatsdateien werden zusammengeführt
- Neutrale Beispieldaten (Durchfluss, Temperatur, Druck, Leistung, Füllstand) und Bildschirmfoto in der README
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
