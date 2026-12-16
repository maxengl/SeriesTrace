# Mitwirken

Beiträge sind willkommen – Fehlermeldungen, Ideen und Pull Requests.

## Entwicklungsumgebung
- Python 3.11 oder neuer, keine weiteren Pakete nötig (für Releases: Python in der Bugfix-Phase, derzeit 3.14)
- Start: `python app.py` (öffnet Edge/Chrome im App-Modus)
- Testdaten: `python tools/beispieldaten_erzeugen.py beispieldaten 7`

## Grundsätze
- **Keine Fremdbibliotheken** ohne vorherige Abstimmung. Das hält das Programm klein und die Lizenzprüfung einfach.
  Neue Abhängigkeiten müssen in `THIRD_PARTY_NOTICES.md` eingetragen werden; die SBOM entsteht beim Release automatisch aus dem gebauten Programm (`tools/make_sbom.py`) – ggf. dort eine Erkennungsregel ergänzen.
- **Texte nur in der Textbibliothek** `web/lang/de.js` (Schlüssel → Text). Im Code `T('bereich.schluessel')` bzw.
  `T('…', { name })` für Platzhalter, im HTML `data-i18n="…"`, `data-i18n-tip="…"` (Tooltip `Titel|Erklärung|Taste`),
  `data-i18n-ph`, `data-i18n-title`; im Python-Teil `texts.t("srv.…")`. Keine festen Texte im Code – so bleibt das
  Programm übersetzbar.
- **Kommentare im Code auf Englisch**, kurz und sachlich; jede Datei beginnt mit einem Kopfkommentar, der ihre Aufgabe
  beschreibt.
- Jede Quelldatei beginnt mit `SPDX-License-Identifier: MIT`.

## Vor einem Pull Request
```
python -m unittest discover -s tests -v
node --test tests/formula.test.js tests/filters.test.js tests/safety.test.js tests/spectrum.test.js
```

## Neue Version veröffentlichen
1. `VERSION` in `app.py` und die Versionsnummern in `version_info.txt` erhöhen, `CHANGELOG.md` ergänzen
2. `git tag vX.Y.Z && git push origin vX.Y.Z` – GitHub baut die EXE und erstellt das Release automatisch
