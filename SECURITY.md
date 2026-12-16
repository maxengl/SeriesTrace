# Sicherheit

SeriesTrace läuft ausschließlich lokal: Der eingebaute Webserver bindet nur an `127.0.0.1`, prüft den Host-Header
und baut keine ausgehenden Verbindungen auf. Gelesen werden nur die CSV-Dateien des gewählten Ordners;
geschrieben wird nur in `%APPDATA%\SeriesTrace\` (Einstellungen, Arbeitsstände, Browser-Profil), bei großen
Datenmengen in die temporäre Arbeitsdatei unter `%LOCALAPPDATA%\SeriesTrace\work\` (wird beim Beenden gelöscht)
und an vom Benutzer gewählte Speicherorte (große Exporte entstehen zuerst als temporäre Datei im Arbeitsordner und
werden erst nach dem Speichern-Dialog an den gewählten Ort verschoben; Teile werden nur an solche, in derselben
Sitzung begonnenen Dateien angehängt). Arbeitsstände im eigenen Ordner werden nur unter einfachen Namen abgelegt
(keine Pfadangaben möglich) und enthalten weder Messwerte noch Zugangsdaten.
Registry-Einträge werden nicht angelegt. Weitere Prozesse startet SeriesTrace nur für das App-Fenster und den
PDF-Druck (Edge/Chrome) sowie – wenn in den Einstellungen eingeschaltet – Hilfsprozesse zum Einlesen (dieselbe EXE,
niedrige Priorität, ohne Netzwerk, nur während des Ladens).

Jede Anfrage an die lokale Schnittstelle muss einen zufälligen Sitzungsschlüssel mitschicken, den nur das App-Fenster
kennt (Schutz gegen CSRF durch fremde Webseiten); zusätzlich werden Host und Herkunft (Origin) geprüft.
Beim CSV-Export werden Texte, die Excel als Formel ausführen würde, mit einem Hochkomma entschärft.

Jedes Release enthält eine Stückliste (`sbom.cdx.json`, CycloneDX 1.6), die aus dem gebauten Programm erzeugt wird und
alle mitgelieferten Komponenten mit Version, CPE und purl enthält – geeignet für Schwachstellen-Scanner.

## Umgang mit gefundenen Schwachstellen

1. **Bewerten:** Betrifft die Schwachstelle SeriesTrace wirklich? Viele CVEs gelten nur für Funktionen, die das Tool
   nicht nutzt (z. B. TLS-Verbindungen oder XML in Python, Netzwerkfunktionen von OpenSSL). Ergebnis festhalten
   (z. B. in Dependency-Track: „nicht betroffen“ mit Begründung).
2. **Beheben:** Fremdkomponente → neuer Build mit aktueller Python-/PyInstaller-Version (Versionsnummer erhöhen,
   Tag setzen; der Release-Workflow nimmt automatisch den neuesten Patchstand). Eigener Code → Korrektur + Test.
3. **Veröffentlichen:** Neues Release mit Hinweis im CHANGELOG; bei relevanten Lücken zusätzlich ein
   GitHub Security Advisory im Repository.

Sicherheitslücken bitte **nicht** als öffentliches Issue melden, sondern vertraulich über
„Security → Report a vulnerability“ in diesem Repository.
