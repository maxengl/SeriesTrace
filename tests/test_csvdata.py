# SPDX-License-Identifier: MIT
"""Automatische Tests für das Einlesen der CSV-Dateien (nur Standardbibliothek).

Ausführen:  python -m unittest discover -s tests -v
"""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from csvdata import CsvFolderSource, LoadCancelled, TimeParser, parse_file, preview_file  # noqa: E402

MIN = 60_000


def write(folder, name, text, encoding="utf-8"):
    path = os.path.join(folder, name)
    with open(path, "w", encoding=encoding, newline="") as fh:
        fh.write(text)
    return path


class TimeParserTest(unittest.TestCase):
    def test_formats(self):
        tp = TimeParser()
        ref = TimeParser().parse("01.12.2026 08:00:00")
        self.assertEqual(tp.parse("2026-12-01 08:00:00"), ref)
        self.assertEqual(tp.parse("2026-12-01T08:00:00"), ref)
        self.assertEqual(tp.parse("12/01/2026 8:00:00 AM"), ref)
        self.assertEqual(tp.parse("01.12.2026 08:00"), ref)
        self.assertEqual(tp.parse("01.12.2026 08:00:00,250"), ref + 250)
        self.assertIsNone(tp.parse("01.12.2026 080000"))                   # Uhrzeit nur mit Doppelpunkten
        self.assertIsNone(tp.parse("kein Datum"))

    def test_forced_mode(self):
        self.assertEqual(TimeParser("mdy").parse("02/03/2026 00:00:00"),
                         TimeParser("ymd").parse("2026-02-03 00:00:00"))
        self.assertIsNone(TimeParser("ymd").parse("03.02.2026 00:00:00"))


class ParseTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def test_wide_semicolon_decimal_comma_with_units(self):
        p = write(self.dir, "a.csv", "Zeit;Druck;Temperatur\n;bar;°C\n01.12.2026 08:00:00;1,5;20,1\n01.12.2026 08:01:00;1,6;\n",
                  encoding="cp1252")
        pf = parse_file(p)
        self.assertIsNone(pf.error)
        self.assertEqual(list(pf.curves["Druck"][1]), [1.5, 1.6])
        self.assertEqual(len(pf.curves["Temperatur"][0]), 1)      # leere Zelle -> kein Wert
        self.assertEqual(pf.units["Druck"], "bar")

    def test_nan_and_inf_are_missing(self):
        p = write(self.dir, "n.csv", "Zeit;Druck\n01.12.2026 08:00:00;1,5\n01.12.2026 08:01:00;NaN\n"
                  "01.12.2026 08:02:00;inf\n01.12.2026 08:03:00;-Infinity\n01.12.2026 08:04:00;2,5\n")
        pf = parse_file(p)
        self.assertEqual(list(pf.curves["Druck"][1]), [1.5, 2.5])  # keine NaN/∞ im Ergebnis

    def test_date_and_time_columns(self):
        p = write(self.dir, "b.csv", "Datum,Uhrzeit,Druck\n2026-12-01,08:00:00,1.25\n2026-12-01,08:15:00,2.5\n")
        pf = parse_file(p)
        t = pf.curves["Druck"][0]
        self.assertEqual(t[1] - t[0], 15 * MIN)

    def test_long_format(self):
        p = write(self.dir, "c.csv", 'VarName;TimeString;VarValue;Validity;Time_ms\n"T1";"12/01/2026 1:00:00 PM";12,5;1;0\n'
                  '"T1";"12/01/2026 1:01:00 PM";13,5;1;0\n"$RT_COUNT$";2;;;\n')
        pf = parse_file(p)
        self.assertEqual(list(pf.curves["T1"][1]), [12.5, 13.5])

    def test_import_options_skip_and_delimiter(self):
        p = write(self.dir, "d.csv", "Titel\nErstellt\nZeit|A\n01.12.2026 08:00:00|1\n01.12.2026 08:01:00|2\n")
        self.assertIsNotNone(parse_file(p).error)
        pf = parse_file(p, {"skip": 2, "delimiter": "|"})
        self.assertEqual(list(pf.curves["A"][1]), [1.0, 2.0])
        self.assertEqual(preview_file(p, {"skip": 2})["curves"], 1)

    def test_progress_callback(self):
        p = write(self.dir, "e.csv", "Zeit;A\n" + "".join(f"01.12.2026 08:{m:02d}:00;{m}\n" for m in range(60)))
        seen = []
        parse_file(p, None, seen.append)
        self.assertTrue(seen and all(0 <= x <= 1 for x in seen))


class TimeColumnsTest(unittest.TestCase):
    """Zeitspalten werden am Inhalt erkannt – unabhängig von Spaltennamen und Hersteller."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def test_time_value_pair_full_name_and_cr_line_endings(self):
        text = '"3+2541-FF21AA Time";"3+2541-FF21AA ValueY"\r01.07.2026 08:00:00;58,59\r01.07.2026 08:00:01;58,60\r'
        pf = parse_file(write(self.dir, "trend.csv", text))
        self.assertIsNone(pf.error)
        self.assertEqual(list(pf.curves), ["3+2541-FF21AA ValueY"])          # vollständiger Spaltentext
        self.assertEqual(list(pf.curves["3+2541-FF21AA ValueY"][1]), [58.59, 58.60])

    def test_mixed_line_endings(self):
        p = write(self.dir, "mix.csv", '"A Time";"A ValueY"\r\r\n01.07.2026 08:00:00;1\r\r\n01.07.2026 08:00:01;2\r\n')
        self.assertEqual(list(parse_file(p).curves["A ValueY"][1]), [1.0, 2.0])

    def test_several_pairs_with_own_timestamps_any_names(self):
        text = ("Stempel 1;Druck;Stempel 2;Durchfluss\n"
                "01.07.2026 08:00:00;1,5;01.07.2026 08:00:00;10\n"
                "01.07.2026 08:00:01;1,6;01.07.2026 08:00:05;11\n"
                "01.07.2026 08:00:02;1,7;;\n")
        pf = parse_file(write(self.dir, "pairs.csv", text))
        self.assertEqual(sorted(pf.curves), ["Druck", "Durchfluss"])
        self.assertEqual(list(pf.curves["Druck"][1]), [1.5, 1.6, 1.7])
        t2 = pf.curves["Durchfluss"][0]
        self.assertEqual(t2[1] - t2[0], 5000)
        self.assertIn("2 Zeitspalten", pf.fmt)

    def test_mixed_blocks_time_with_several_values(self):
        text = ("Zeit;A;B;Zeit;C\n"
                "2026-07-01 08:00:00;1;2;2026-07-01 09:00:00;3\n"
                "2026-07-01 08:01:00;4;5;2026-07-01 09:01:00;6\n")
        pf = parse_file(write(self.dir, "blocks.csv", text))
        self.assertEqual(list(pf.curves), ["A", "B", "C"])
        self.assertEqual(pf.curves["C"][0][0] - pf.curves["A"][0][0], 3_600_000)

    def test_utf16_with_bom_like_control_system_export(self):
        text = '"3+2541-FF21AA Time";"3+2541-FF21AA ValueY"\r\n01.07.2026 08:00:00;58,59\r\n01.07.2026 08:00:01;58,60\r\n'
        p = os.path.join(self.dir, "Daten.csv")
        with open(p, "wb") as fh:
            fh.write(text.encode("utf-16"))                                  # mit Kennung ÿþ
        pf = parse_file(p)
        self.assertIsNone(pf.error)
        self.assertEqual(list(pf.curves["3+2541-FF21AA ValueY"][1]), [58.59, 58.60])
        self.assertEqual(pf.encoding, "UTF-16 LE mit BOM")
        self.assertTrue(preview_file(p)["raw"][0].startswith('"3+2541'))

    def test_utf16_without_bom(self):
        p = os.path.join(self.dir, "ohne_bom.csv")
        with open(p, "wb") as fh:
            fh.write("Zeit;Druck\r\n01.07.2026 08:00:00;1,5\r\n".encode("utf-16-le"))
        self.assertEqual(list(parse_file(p).curves["Druck"][1]), [1.5])

    def test_progress_by_rows_and_preview_limit(self):
        text = "Zeit;A\n" + "".join(f"01.12.2026 {h:02d}:{m:02d}:00;{m}\n" for h in range(24) for m in range(60))
        p = write(self.dir, "lang.csv", text)
        seen = []
        pf = parse_file(p, None, seen.append)
        self.assertEqual(pf.rows, 1440)
        self.assertTrue(seen and seen == sorted(seen) and all(0 <= x <= 1 for x in seen))
        self.assertEqual(parse_file(p, max_rows=100).rows, 100)

    def test_large_numbers_are_values_not_unix_time(self):
        text = "Zeit;Zaehler\n01.07.2026 08:00:00;1234567890\n01.07.2026 08:01:00;1234567990\n"
        pf = parse_file(write(self.dir, "big.csv", text))
        self.assertEqual(list(pf.curves["Zaehler"][1]), [1234567890.0, 1234567990.0])

    def test_broken_file_does_not_stop_folder(self):
        write(self.dir, "ok.csv", "Zeit;Druck\n01.07.2026 08:00:00;1\n")
        with open(os.path.join(self.dir, "kaputt.csv"), "wb") as fh:
            fh.write(b'Zeit;"Druck\n\x00\x00"defekt')
        src = CsvFolderSource()
        res = src.load(self.dir)
        self.assertEqual([c.name for c in src.curves], ["Druck"])
        self.assertEqual(len(res["files"]), 2)


class EncodingTest(unittest.TestCase):
    """Zeichenkodierung erkennen und anzeigen."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        self.text = "Zeit;Druck Kühler;Temperatur Öl\r\n01.07.2026 08:00:00;1,5;20\r\n"

    def tearDown(self):
        self.tmp.cleanup()

    def file(self, codec, bom=b""):
        p = os.path.join(self.dir, codec + ".csv")
        with open(p, "wb") as fh:
            fh.write(bom + self.text.encode(codec))
        return p

    def test_detection(self):
        cases = {
            ("utf-8", b""): "UTF-8", ("utf-8", b"\xef\xbb\xbf"): "UTF-8 mit BOM",
            ("cp1252", b""): "Windows-1252", ("cp850", b""): "DOS/OEM 850 (vermutet)",
            ("utf-16-le", b""): "UTF-16 LE ohne BOM", ("utf-16-be", b""): "UTF-16 BE ohne BOM",
            ("utf-32", b""): "UTF-32 LE mit BOM",
        }
        for (codec, bom), label in cases.items():
            pf = parse_file(self.file(codec, bom))
            self.assertEqual(pf.encoding, label, codec)
            self.assertEqual(sorted(pf.curves), ["Druck Kühler", "Temperatur Öl"], codec)   # Umlaute korrekt

    def test_forced_encoding(self):
        p = self.file("cp1252")
        pf = parse_file(p, {"encoding": "iso-8859-15"})
        self.assertEqual(pf.encoding, "ISO-8859-15 (Latin-9) (eingestellt)")
        self.assertIn("Druck Kühler", pf.curves)

    def test_ascii(self):
        p = write(self.dir, "a.csv", "Zeit;A\n01.07.2026 08:00:00;1\n")
        self.assertEqual(parse_file(p).encoding, "ASCII")


class OneFilePerSeriesTest(unittest.TestCase):
    """Eine Datei je Datenpunkt, Spalten Datum,Uhrzeit,Wert – Name kommt aus dem Dateinamen."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        write(self.dir, "Temperatur Wohnzimmer.202611.csv", "Datum,Uhrzeit,Wert\n2026-11-30,23:00:00,21.5\n2026-11-30,23:30:00,21.4\n")
        write(self.dir, "Temperatur Wohnzimmer.202612.csv", "Datum,Uhrzeit,Wert\n2026-12-01,00:00:00,21.3\n")
        write(self.dir, "Aussentemperatur.202612.csv", "2026-12-01,00:00:00,-2.5\n2026-12-01,00:30:00,-2.7\n")   # ohne Kopfzeile

    def tearDown(self):
        self.tmp.cleanup()

    def test_names_from_files_and_merge_months(self):
        src = CsvFolderSource()
        src.load(self.dir)
        byname = {c.name: c for c in src.curves}
        self.assertEqual(set(byname), {"Temperatur Wohnzimmer", "Aussentemperatur"})
        self.assertEqual(list(byname["Temperatur Wohnzimmer"].v), [21.5, 21.4, 21.3])
        self.assertEqual(list(byname["Aussentemperatur"].v), [-2.5, -2.7])

    def test_force_header_names(self):
        src = CsvFolderSource()
        src.load(self.dir, options={"names": "header"}, exclude=["Aussentemperatur.202612.csv"])
        self.assertEqual([c.name for c in src.curves], ["Wert"])


class FolderTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        write(self.dir, "1.csv", "Zeit;A;B\n01.12.2026 08:00:00;1;10\n01.12.2026 08:01:00;2;20\n")
        write(self.dir, "2.csv", "Zeit;B;A\n01.12.2026 08:02:00;30;3\n01.12.2026 08:01:00;99;2\n")
        write(self.dir, "3.csv", "Zeit;C\n01.12.2026 08:00:00;5\n")

    def tearDown(self):
        self.tmp.cleanup()

    def test_merge_by_name_across_files(self):
        src = CsvFolderSource()
        res = src.load(self.dir)
        byname = {c.name: c for c in src.curves}
        self.assertEqual(set(byname), {"A", "B", "C"})
        self.assertEqual(list(byname["A"].v), [1.0, 2.0, 3.0])            # sortiert, doppelte Zeitstempel zusammengefasst
        self.assertEqual(byname["A"].conflicts, 0)                        # gleicher Wert -> kein Konflikt
        self.assertEqual(byname["B"].conflicts, 1)                        # 20 vs. 99 -> Konflikt
        self.assertEqual(sorted(byname["A"].files), ["1.csv", "2.csv"])
        self.assertEqual(len(res["files"]), 3)

    def test_cancel_keeps_previous_state(self):
        src = CsvFolderSource()
        src.load(self.dir, exclude=["3.csv"])
        before = [c.name for c in src.curves]
        with self.assertRaises(LoadCancelled):
            src.load(self.dir, cancel=lambda: True)
        self.assertEqual([c.name for c in src.curves], before)          # alter Stand bleibt erhalten

    def test_exclude_and_pattern(self):
        src = CsvFolderSource()
        src.load(self.dir, exclude=["3.csv"])
        self.assertNotIn("C", [c.name for c in src.curves])
        src.load(self.dir, pattern="1*.csv")
        self.assertEqual(sorted(c.name for c in src.curves), ["A", "B"])

    def test_binary_series(self):
        src = CsvFolderSource()
        src.load(self.dir)
        data = src.curves[0].to_bytes()
        n = int.from_bytes(data[:4], "little")
        self.assertEqual(len(data), 8 + n * 16)

    def test_shared_time_axes_across_files_and_sources(self):
        d = self.dir
        for day in (1, 2):
            write(d, f"tag{day}.csv", f"Zeit;Druck;Fluss\n0{day}.12.2026 08:00:00;1;2\n0{day}.12.2026 08:01:00;3;4\n")
        src = CsvFolderSource()
        src.load(d)
        by = {c.name: c for c in src.curves}
        self.assertIs(by["Druck"].t, by["Fluss"].t)                     # gemeinsame Zeitachse über 2 Dateien
        self.assertIsNot(by["A"].t, by["Druck"].t)
        self.assertEqual([s[2] for s in by["Druck"].segments], [0, 1])
        self.assertEqual(by["Druck"].files[by["Druck"].segments[1][2]], "tag2.csv")

    def test_identical_time_columns_share_axis(self):
        write(self.dir, "paar.csv", "Zeit;P;Zeit;Q\n01.12.2026 08:00:00;1;01.12.2026 08:00:00;5\n01.12.2026 08:00:01;2;01.12.2026 08:00:01;6\n")
        src = CsvFolderSource()
        src.load(self.dir, exclude=["1.csv", "2.csv", "3.csv"])
        by = {c.name: c for c in src.curves}
        self.assertIs(by["P"].t, by["Q"].t)                       # inhaltlich gleich -> zusammengelegt

    def test_progress_reports(self):
        seen = []
        CsvFolderSource().load(self.dir, progress=seen.append)
        self.assertEqual(seen[-1]["phase"], "merge")
        self.assertTrue(all(0 <= d["pct"] <= 100 for d in seen))


class ParallelTest(unittest.TestCase):
    """Paralleles Einlesen muss exakt dasselbe Ergebnis liefern wie das Einlesen auf einem Kern."""

    @classmethod
    def setUpClass(cls):
        import parallel
        cls.parallel = parallel
        cls._old = (parallel.MIN_FILE_BYTES, parallel.MIN_BLOCK_BYTES)
        parallel.MIN_FILE_BYTES, parallel.MIN_BLOCK_BYTES = 0, 1          # auch kleine Testdateien aufteilen
        cls.par = parallel.ParallelReader(3)
        cls.tmp = tempfile.TemporaryDirectory()

    @classmethod
    def tearDownClass(cls):
        cls.par.close()
        cls.parallel.MIN_FILE_BYTES, cls.parallel.MIN_BLOCK_BYTES = cls._old
        cls.tmp.cleanup()

    def same(self, name, text, encoding="utf-8", newline="\n", options=None):
        p = os.path.join(self.tmp.name, name)
        with open(p, "w", encoding=encoding, newline=newline) as fh:
            fh.write(text)
        a = parse_file(p, options)
        b = parse_file(p, options, progress=lambda _f: None, par=self.par)
        self.assertIn("parallel gelesen", b.fmt)
        self.assertEqual(list(a.curves), list(b.curves))
        for k in a.curves:
            self.assertEqual(list(a.curves[k][0]), list(b.curves[k][0]), k)
            self.assertEqual(list(a.curves[k][1]), list(b.curves[k][1]), k)
        self.assertEqual((a.rows, a.skipped, a.units), (b.rows, b.skipped, b.units))

    @staticmethod
    def rows(n, fmt):
        return "".join(fmt(i, f"{i // 3600 % 24:02d}:{i // 60 % 60:02d}:{i % 60:02d}") for i in range(n))

    def test_gaps_units_and_two_time_columns(self):
        body = self.rows(3000, lambda i, hms: f"01.12.2026 {hms};{'' if i % 7 == 0 else i};"
                                              f"01.12.2026 {hms};{i * 2 if i % 500 else ''}\n")
        self.same("a.csv", "Zeit A;Wert A;Zeit B;Wert B\n;bar;;°C\n" + body)

    def test_utf16_crlf_and_skip(self):
        body = self.rows(2500, lambda i, hms: f"2026-12-01 {hms};{i},5;{-i}\n")
        self.same("b.csv", "Export vom 01.12.2026\nZeit;Druck;Fluss\n" + body, encoding="utf-16",
                  newline="\r\n", options={"skip": 1})

    def test_quoted_newlines_fall_back(self):
        body = self.rows(2500, lambda i, hms: f'01.12.2026 {hms};{i};"Text\nmit Umbruch"\n')
        p = os.path.join(self.tmp.name, "q.csv")
        with open(p, "w", encoding="utf-8", newline="\n") as fh:
            fh.write("Zeit;A;Notiz\n" + body)
        a = parse_file(p)
        b = parse_file(p, progress=lambda _f: None, par=self.par)
        self.assertIn("auf einem Kern", b.fmt)
        self.assertEqual(list(a.curves["A"][1]), list(b.curves["A"][1]))

    def test_headerless_cp1252(self):
        body = self.rows(2500, lambda i, hms: f"01.12.2026;{hms};{i % 13}\n")
        self.same("c.csv", body, encoding="cp1252")


if __name__ == "__main__":
    unittest.main()
