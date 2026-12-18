# Änderungen

## 3.9.1 – 2026-12-16
Fehlerkorrekturen aus dem ersten Blick auf 3.9.0:
- **Laden abbrechen:** Beim gleichzeitigen Lesen vieler Dateien wird „Abbrechen“ jetzt sofort umgesetzt, auch
  während die Hilfsprozesse noch starten (unter Windows bei der EXE spürbar langsam).
- **Fortschritt:** läuft nur noch vorwärts. Das Übernehmen der gleichzeitig gelesenen Dateien heißt jetzt
  „Kurven werden zusammengeführt“ statt scheinbar ein zweites Einlesen von 0 % an.
- **Dateien & Import:** größerer Dialog mit fester Höhe; die Dateiliste scrollt in sich (waagerecht und senkrecht),
  die Scrollbalken sind immer sichtbar. Die Importeinstellungen rechts scrollen als Ganzes, die Vorschau behält ihre
  Höhe. Knopf „Übernehmen & neu einlesen“ wieder mit Leerzeichen. Alle Dialoge in kleinen Fenstern geprüft.
- Live-Abfrage pausiert, solange ein Ordner geladen wird.
- Release-Workflow startet auch bei Tags mit großem V (`V3.9.1`); `.gitignore` schließt den Testdaten-Ordner aus.
- **README neu gegliedert:** Schnellstart als Anleitung in zehn Schritten, Tabelle Maus und Tastatur, Funktionen im
  Überblick (Tabelle) und im Detail, Abschnitt „Besonderheiten“ (u. a. große Datenmengen, mehrere Kerne) und
  „Ausblick“ mit V3.10 (weitere Analysefunktionen in drei Paketen), V4.0 (Zeitreihendatenbanken, Dashboard,
  Berichtsvorlagen) und V5.0 (Webserver).

## 3.9.0 – 2026-12-15
Erweiterungen:
- **Bericht – Analyse je Kurve:** Verteilung, Dauerlinie, Tagesgang, Spektrum und XY sind einzeln wählbar (bisher nur
  „Verteilung und Dauerlinie“ zusammen). Die Auswahl wird gemerkt; alte Einstellungen werden übernommen.
- **Bericht – Intervalltabelle wie im CSV-Export:** Zusatzspalten Minimum, Maximum, Anzahl Werte, Verfügbarkeit und
  Qualitätshinweis wählbar; Kennzahl je Kurve und Schwellen (Mindestverfügbarkeit, eingefroren ab, leer bei zu wenig
  Daten) wie im Export.
- **Viele Dateien parallel:** Mit „Mehrere Prozessorkerne“ werden kleinere Dateien gleichzeitig gelesen, je
  Hilfsprozess eine (bisher wurden nur große Dateien geteilt). Gemessen mit 30 Tagesdateien und 2 Kernen:
  4,4 s → 2,5 s, Ergebnis identisch.
- **Sehr große Bereiche:** Tagesgang und Spektrum funktionieren jetzt auch blockweise (Tagesgang: Mittelwert und
  Spannweite je 15 Minuten; Spektrum: aus Mittelwerten auf einem gleichmäßigen Raster, lange Perioden bleiben
  erkennbar). Nur XY braucht weiterhin alle Wertepaare auf einmal.
- Seitenzahl im Bericht aus der Textbibliothek.
- Neue Tests: Tagesgang und Raster-Mittelwerte blockweise gegen die direkte Berechnung, viele Dateien parallel
  gegen nacheinander.

## 3.8.3 – 2026-12-15
Bedienung:
- **Ladeanzeigen:** Laufende Berechnungen zeigen einen dünnen Ladebalken über dem betroffenen Bereich – in der
  Analyse (alle Reiter, mit Prozent bei blockweiser Berechnung), in der Kurventabelle (Bereichsstatistik) und in der
  Berichtsvorschau. Der alte Inhalt bleibt leicht abgeblendet sichtbar, alles bleibt bedienbar; kurze Vorgänge
  (unter 150 ms) zeigen keinen Balken.
- **Export:** Fortschrittsbalken im Export-Dialog statt eines Kreises im Hintergrund. „Abbrechen“ hält einen laufenden
  Export an. Der Speichern-Dialog erscheint erst, wenn die Datei fertig ist; große Exporte entstehen dazu als
  temporäre Datei im Arbeitsordner und werden danach an den gewählten Ort verschoben.
- **Live:** Knopf Pause/Weiter neben „Live“. Pause hält die Ansicht an (neue Werte werden weiter eingelesen), Weiter
  springt zu den neuesten Werten und folgt ihnen wieder.
- **Dateien & Import:** Kontrollkästchen im Spaltenkopf für alle Dateien (zeigt „teilweise“); mehrere Zeilen markieren
  mit Klick, Strg+Klick und Umschalt+Klick, dann „Markierte an“ / „Markierte aus“ oder Leertaste.

## 3.8.2 – 2026-12-15
Fehlerkorrekturen aus dem Windows-Test:
- Einstellungen und andere hohe Dialoge: Der Inhalt lässt sich scrollen, die Knöpfe (Übernehmen/Abbrechen) bleiben
  immer unten sichtbar.
- Analyse: Die Reiter brechen bei schmalem Fenster in eine zweite Zeile um statt einen Scrollbalken zu zeigen.
- Eingabefelder zeigen keine Vorschlagslisten früherer Eingaben (Autofill des Browsers) mehr.
- Die Statuszeile bleibt bei geöffneter Analyse sichtbar; das Diagramm gibt dafür Höhe ab.
- Die Ladeanzeige liegt jetzt immer über offenen Dialogen (Bericht, Export).
- Kopfzeile: Der Programmname steht nur noch in der Titelleiste, „Ordner wählen …“ beginnt links (Platz für die
  Datenbankanbindung in 4.0).
- Kurventabelle: Bei Kurven aus der Arbeitsdatei zeigt das Ereignis-Symbol die Anzahl in der ganzen Kurve
  (blockweise im Hintergrund gezählt, „…“ während des Zählens).
- Die Ladegrenze für vollständig geladene Bereiche wird beim Öffnen des Ordners festgelegt und ändert sich nicht
  mehr mit dem freien Speicher. Kommt beim Export trotzdem „zu groß“, wird automatisch in Teilen exportiert.
- Berichtsvorschau: Jede Änderung erzeugt eine neue Vorschau, überholte Vorschauen werden verworfen; ein Ladebalken
  zeigt, dass gerechnet wird. Bei einem Fehler steht die Meldung auch in der Vorschau statt einer veralteten Seite.
  Ist ein einzelnes Intervall zu groß zum Laden, gibt es einen klaren Hinweis.
- Analyse: Bei zu großen Bereichen erscheint der Hinweis bei Tagesgang, Spektrum und XY direkt im Reiter. Die
  Zeitraumzeile nennt die Berechnungsart („vollständig geladen (N Werte)“ oder „blockweise berechnet (N Blöcke)“);
  bei blockweiser Berechnung läuft ein Ladebalken mit Prozent über dem Inhalt.
- Restliche fest eingetragene Texte (Tooltips der Kurventabelle, Formelliste, Bericht) in die Textbibliothek
  übernommen.

## 3.8.1 – 2026-12-13
- **Ereignisse blockweise:** Bei sehr großen Bereichen werden Ereignisse jetzt auch blockweise gefunden – in den
  Kennzahlen, in der Ereignisliste der Analyse und im Bericht. Ereignisse über eine Blockgrenze werden zusammengefügt,
  Zusammenfassen und Mindestdauer gelten danach wie gewohnt; die Bezugskurve („Abweichung von Kurve“) wird je Block
  geladen. Ergebnis identisch mit der Berechnung über den ganzen Bereich (getestet für Grenzwerte, Gradient,
  Abweichung vom gleitenden Mittel und von einer anderen Kurve).
- **Behoben – Bericht mit Arbeitsdatei:** Ereignisliste und Ereignisanzahl im Bericht nutzten den gerade sichtbaren
  Ausschnitt statt des Berichtszeitraums. Außerdem war die Option „Ereignisse“ ausgegraut, wenn weit herausgezoomt war.
- **Behoben – Ereignisliste:** Ein Klick auf ein Ereignis sprang bei Kurven aus der Arbeitsdatei unter Umständen zum
  falschen Ereignis.
- **Export abbrechen:** Ein großer Export (in Teilen) hat einen Abbrechen-Knopf; die angefangene Datei wird gelöscht
  (nur Dateien, die in derselben Sitzung im Speichern-Dialog gewählt wurden). Die Fortschrittsanzeige läuft jetzt
  korrekt bis 100 %.
- **Eingefrorene Werte im Export:** Ein Abschnitt mit gleichbleibendem Wert wird über seine ganze Länge gemessen,
  auch wenn er vor dem Exportzeitraum beginnt oder danach weitergeht. Dadurch stimmen Exporte in Teilen exakt mit
  dem Export in einem Stück überein (getestet: 615 Hinweise, identisch).
- Roadmap: Bis einschließlich 3.x ausschließlich CSV; die InfluxDB-Anbindung kommt mit 4.0.
- **Neu: `tools/testdaten_erzeugen.bat`** erzeugt CSV-Testdaten unter Windows ohne Zusatzsoftware (eingebaute
  PowerShell): 365 Tagesdateien (ca. 140 MB), eine große Datei (26 Mio. Zeilen, ca. 1,1 GB), eine sehr große Datei
  (45 Mio. Werte je Kurve, ca. 1,3 GB – mehr als je auf einmal geladen wird) und eine Live-Datei, die jede Sekunde
  wächst. Enthalten sind Ausreißer (Ereignisse), eingefrorene Werte, ein fehlender Tag und Lücken.

## 3.8.0 – 2026-12-13
- **Mehrere Kerne auch mit Arbeitsdatei:** Große Dateien werden parallel gelesen; jeder fertige Block geht sofort in
  die Arbeitsdatei. Ergebnis identisch mit dem Einlesen auf einem Kern.
- **Keine feste Grenze von 20 Mio. Werten mehr:** Bereiche, die in den Speicher passen, werden vollständig geladen.
  Die Grenze richtet sich nach dem freien Arbeitsspeicher (8 %, 10–40 Mio. Werte je Kurve).
- **Blockweise Berechnung großer Bereiche (Stufe 3):** Größere Bereiche werden in Blöcken zu 4 Mio. Werten auf
  mehreren Rechen-Threads berechnet und exakt zusammengeführt. Das gilt für Kennzahlen, Bereichsstatistik,
  Median/Perzentile (exakt über Werteklassen), Verteilung, Dauerlinie und Filter (Blöcke mit Rand).
  Export und Intervalltabelle im Bericht werden in Teilen an Intervallgrenzen berechnet. Der Export schreibt jeden Teil
  direkt in die Datei; das Anhängen ist nur an Dateien erlaubt, die in der Sitzung im Speichern-Dialog gewählt wurden.
- Die Min/Max-Detailstufen begrenzen weiterhin den Speicher für die *Anzeige*; Berechnungen nutzen immer alle
  Originalwerte.
- Export, Bericht und ihre Vorschauen laufen nacheinander, damit sie sich die geladenen Bereiche nicht gegenseitig
  ersetzen.
- „Bereich zu groß“ ist keine Fehlermeldung mehr in der Browser-Konsole (Antwort 200 mit JSON statt 413).
- Neue Tests: blockweise Kennzahlen gegen die Berechnung über den ganzen Bereich (auch mit Filter), Blöcke mit Rand,
  paralleles Einlesen mit Arbeitsdatei, Ladegrenze, Anhängen nur an gewählte Dateien.
- Gemessen (1 Jahr, 4 Kurven, 12,6 Mio. Werte, Testgrenze 2 Mio.): Kennzahlen, Bereichsstatistik, Export (Stunde/Tag/Monat/Rohwerte) und Bericht sind
  identisch mit dem Arbeitsspeicher-Modus.
  1,04-GB-Datei (26 Mio. Werte je Kurve), ganzes Jahr, Grenze 10 Mio.: Kennzahlen in 7 s auf einem Rechen-Thread,
  Programmfenster dabei höchstens ca. 1,2 GB.

## 3.7.0 – 2026-12-13

- **Live-Ansicht für CSV-Ordner:** Schaltfläche „Live“ übernimmt laufend neue Daten – angehängte Zeilen und neue
  Dateien im Ordner. Nur geänderte Dateien werden gelesen und nur neue Werte übertragen. „Folgen“ hält die
  Anzeigedauer und wandert mit; Zoomen/Verschieben pausiert, ein Klick springt ans Ende. Prüfintervall 1–60 s.
  Verkürzte/neu geschriebene Dateien oder neue Kurven führen zu einem automatischen Neuladen. Funktioniert auch mit
  der Arbeitsdatei.
- **Textbibliothek für Übersetzungen:** Alle Texte der Oberfläche und des Hintergrundprogramms stehen in
  `web/lang/de.js`; Code und HTML verweisen nur auf Schlüssel. Sprachwahl unter Einstellungen → Anzeige (weitere
  Sprachen durch Kopieren und Übersetzen der Datei).
- **Programmkommentare auf Englisch** (Python, JavaScript, CSS, HTML).
- Übersichtsleiste: dünn besetzte Daten werden als Linie statt als Punkte gezeichnet.

## 3.6.0 – 2026-12-13

- **Arbeitsdatei für große Datenmengen:** Ab einer einstellbaren Grenze (Standard: 1 GB CSV oder 30 % des freien
  Arbeitsspeichers) werden die Werte in einer temporären Arbeitsdatei abgelegt statt im Arbeitsspeicher. Das Fenster
  lädt nur den sichtbaren Ausschnitt (Detailstufen bzw. Originalwerte) nach. Analyse, Bereichsstatistik, Spektrum,
  Bericht und Export rechnen mit den Originalwerten des Bereichs (bis 20 Mio. Werte je Kurve und Bereich) –
  Ergebnisse identisch zum Arbeitsspeicher-Modus. Einstellung automatisch / immer / nie mit Infozeile; die
  Statuszeile zeigt den Modus. Die Arbeitsdatei wird beim Beenden gelöscht, Reste nach einem Absturz beim
  nächsten Start. Nur Python-Standardbibliothek (keine Datenbank, keine Fremdkomponente).
  Messung mit 1,04 GB CSV (104 Mio. Werte): Hintergrundprogramm max. ca. 250 MB statt 1,25 GB, Programmfenster
  ca. 1,0 statt 2,6 GB, Kennzahlen identisch. Große Einzeldateien werden blockweise geschrieben.
- **Arbeitsstände:** neuer Dialog. Speichern unter einem Namen im SeriesTrace-Ordner oder „Speichern unter …“;
  Öffnen per Dropdown (neueste oben) oder „Aus Datei …“ mit **Vorschau** (Datenquelle, Zeitraum, Kurven mit Farbe,
  Diagrammbereich, Filtern und Ereignisregeln; Warnung bei fehlendem Ordner). Arbeitsstände enthalten jetzt auch
  Diagrammbereiche und Live-Einstellungen (ältere Dateien öffnen weiterhin).
- README: Ausblick auf die Anbindung von Zeitreihendatenbanken (InfluxDB u. a.).
- Neue Tests: Arbeitsdatei (identische Ergebnisse, Ausschnitte, Detailstufen, Aufräumen), Live-Abfrage
  (Arbeitsspeicher und Arbeitsdatei), Arbeitsstand-Namen.

## 3.5.0 – 2026-12-13

- **Detailstufen (Min/Max-Pyramide):** Große Kurven werden über vorberechnete Zusammenfassungen gezeichnet. Der
  Aufwand je Bild hängt von der Bildschirmbreite ab statt von der Datenmenge – ein Jahr mit 10-s-Werten (12,6 Mio.
  Werte) in ca. 3 ms statt 210 ms. Spitzen bleiben erhalten, beim Hineinzoomen werden die Originalwerte gezeichnet.
  Auch die automatische Y-Skalierung und die Übersichtsleiste nutzen die Stufen
- **Diagrammbereiche:** mehrere Diagramme untereinander mit gemeinsamer Zeitachse; Kurven per Ziehen aus der Legende
  zuordnen oder über das Augen-Menü (alle in einem / jede in eigenem Bereich). Y-Achse je Bereich, Y-Zoom im
  Bereich unter der Maus
- **Spektralanalyse (FFT)** als neuer Reiter „Spektrum“ in der Analyse: stärkste Periodendauern mit Amplitude,
  Welch-Verfahren, im Rechen-Thread
- **Kalender-Schnellwahl** im Zeit-Menü: Heute, Gestern, diese/letzte Woche, dieser/letzter Monat, dieses/letztes
  Jahr (Tages-, Wochen- und Jahresbeginn wie im Export; ohne Daten von heute bezogen auf das Datenende)
- **Animationen:** weiches Zoomen und Springen, Einzeichnen nach dem Laden, Überblenden beim Ein-/Ausblenden, Menüs und
  Dialoge. Einstellung automatisch (System) / an / aus – automatisch folgt der Windows-Einstellung
  „Animationseffekte“ und bleibt ohne Grafikkarte (z. B. Remotedesktop) oder bei langsamem Zeichnen aus
- **Grafik-Erkennung:** Einstellungen zeigen Grafikchip, WebGL/WebGPU bzw. Software-Darstellung und die Zeichenzeit
- Analyse: Statistik wird nur noch für „Kennzahlen“ und „Verteilung“ berechnet (andere Reiter öffnen schneller)
- Neue Tests: FFT, Spektrum (Perioden und Amplituden), Detailstufen

## 3.4.1 – 2026-12-10

- **Sicherheit – Sitzungsschlüssel:** Die lokale Schnittstelle verlangt einen zufälligen Schlüssel je Programmstart,
  den nur das App-Fenster kennt; zusätzlich Prüfung der Herkunft (Origin). Fremde Webseiten im Browser können so
  keine Funktionen auslösen (CSRF)
- **Sicherheit – CSV-Export:** Texte, die Excel als Formel ausführen würde (`=`, `+`, `-`, `@` am Anfang), werden mit
  einem Hochkomma entschärft – auch beim Kopieren der Bereichsanalyse
- **SBOM aus dem Release:** `tools/make_sbom.py` erzeugt die Stückliste beim Build aus dem fertigen Programmordner –
  alle Dateien mit SHA-256, Fremdkomponenten mit exakter Version, CPE und purl. Sie liegt im ZIP und als eigene Datei
  am Release; die bisherige handgepflegte `sbom.cdx.json` im Repository entfällt. Format CycloneDX 1.6 mit Hersteller
  je Komponente und Ersteller der SBOM (nach BSI TR-03183-2)
- **Build mit Python 3.14:** Python 3.12 bekommt nur noch Sicherheitskorrekturen als Quelltext, ohne Windows-Builds –
  damit blieben OpenSSL & Co. in der EXE auf altem Stand. Releases werden jetzt mit einer gepflegten Python-Version
  gebaut; Tests laufen mit 3.11 und 3.14
- Neue Tests: Schnittstellen-Sicherheit, Formel-Schutz, SBOM-Erzeugung
- README: Hinweis zur Entstehung – entwickelt mit Unterstützung von KI (Claude von Anthropic)
- Farbbalken an der Y-Achse: bei gemeinsamer Achse neutral grau statt in der Farbe einer Kurve; Tooltip über der
  Achse erklärt, zu welcher Kurve die Skala gehört und wie man wechselt

## 3.4.0 – 2026-12-09

- **Rechnen im Hintergrund:** Filter, Ereignisse, die Kennzahlen der Bereichsanalyse und der Analyse laufen in einem
  eigenen Rechen-Thread (Web Worker) – das Fenster bleibt bedienbar. Eine neue Eingabe bricht die laufende
  Berechnung derselben Kurve ab. Ergebnisse identisch zur bisherigen Berechnung
- **Mehrere Kurven gleichzeitig:** Mit „Mehrere Prozessorkerne nutzen“ arbeiten so viele Rechen-Threads, wie Kerne
  genutzt werden (je Kurve einer) – z. B. nach dem Laden mit mehreren gefilterten Kurven
- README mit neuem Bildschirmfoto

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
