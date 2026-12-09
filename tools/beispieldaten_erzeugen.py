# SPDX-License-Identifier: MIT
"""Erzeugt Beispiel-CSV-Dateien zum Testen (Tagesdateien, Kurven über Dateigrenzen hinweg).

Aufruf:  python tools/beispieldaten_erzeugen.py [Zielordner] [Tage]
"""
import datetime as dt
import math
import os
import random
import sys

target = sys.argv[1] if len(sys.argv) > 1 else "beispieldaten"
days = int(sys.argv[2]) if len(sys.argv) > 2 else 10
os.makedirs(target, exist_ok=True)
random.seed(1)
start = dt.datetime(2026, 11, 1)
step = dt.timedelta(minutes=1)

for d in range(days):
    day0 = start + dt.timedelta(days=d)
    names = ["Durchfluss", "Temperatur", "Druck", "Leistung"]
    units = ["m³/h", "°C", "bar", "kW"]
    if d >= days // 2:                    # ab Tagesmitte kommt eine neue Kurve hinzu,
        names.append("Füllstand")         # Spaltenreihenfolge ändert sich
        units.append("%")
        names[1], names[2] = names[2], names[1]
        units[1], units[2] = units[2], units[1]
    path = os.path.join(target, f"Beispiel_{day0:%Y%m%d}.csv")
    with open(path, "w", encoding="cp1252", newline="") as fh:
        fh.write("Zeitstempel;" + ";".join(names) + "\r\n")
        fh.write(";" + ";".join(units) + "\r\n")
        t = day0
        while t < day0 + dt.timedelta(days=1):
            if d == 3 and 10 <= t.hour < 12:    # Datenlücke
                t += step
                continue
            h = t.hour + t.minute / 60 + d * 24
            vals = {
                "Durchfluss": 420 + 180 * math.sin((h - 9) / 24 * 2 * math.pi) + random.gauss(0, 12),
                "Temperatur": 21.0 + 3.0 * math.sin((h - 14) / 24 * 2 * math.pi) + random.gauss(0, 0.1),
                "Druck": max(0.0, 4.2 + 0.6 * math.sin(h / 1.7) + random.gauss(0, 0.04)),
                "Leistung": 85 + 20 * math.sin(h / 1.7 + 0.5) + random.gauss(0, 1.5),
                "Füllstand": 55 + 25 * math.sin(h / 5.0) + random.gauss(0, 0.5),
            }
            row = [t.strftime("%d.%m.%Y %H:%M:%S")] + [f"{vals[n]:.3f}".replace(".", ",") for n in names]
            fh.write(";".join(row) + "\r\n")
            t += step
print(f"{days} Dateien in '{target}' erzeugt.")
