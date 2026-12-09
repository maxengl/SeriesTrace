# Sicherheit

SeriesTrace läuft ausschließlich lokal: Der eingebaute Webserver bindet nur an `127.0.0.1`, prüft den Host-Header
und baut keine ausgehenden Verbindungen auf. Gelesen werden nur die CSV-Dateien des gewählten Ordners;
geschrieben wird nur in `%APPDATA%\SeriesTrace\` und an vom Benutzer gewählte Speicherorte.

Sicherheitslücken bitte **nicht** als öffentliches Issue melden, sondern vertraulich über
„Security → Report a vulnerability“ in diesem Repository.
