# Mitwirken

Beiträge sind willkommen – Fehlermeldungen, Ideen und Pull Requests.

## Entwicklungsumgebung
- Python 3.10 oder neuer, keine weiteren Pakete nötig
- Start: `python app.py` (öffnet Edge/Chrome im App-Modus)
- Testdaten: `python tools/beispieldaten_erzeugen.py beispieldaten 7`

## Grundsätze
- **Keine Fremdbibliotheken** ohne vorherige Abstimmung. Das hält das Programm klein und die Lizenzprüfung einfach.
  Neue Abhängigkeiten müssen in `THIRD_PARTY_NOTICES.md` und `sbom.cdx.json` eingetragen werden.
- Oberfläche auf Deutsch, kurze verständliche Tooltips (`data-tip="Titel|Erklärung|Taste"`).
- Jede Quelldatei beginnt mit `SPDX-License-Identifier: MIT`.

## Vor einem Pull Request
```
python -m unittest discover -s tests -v
node --test tests/formula.test.js tests/filters.test.js
```

## Neue Version veröffentlichen
1. `VERSION` in `app.py` und die Versionsnummern in `version_info.txt` erhöhen, `CHANGELOG.md` ergänzen
2. `git tag vX.Y.Z && git push origin vX.Y.Z` – GitHub baut die EXE und erstellt das Release automatisch
