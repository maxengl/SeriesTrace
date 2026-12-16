# SPDX-License-Identifier: MIT
"""Work file (large data sets) and live mode: results must be identical to memory mode."""

import os
import shutil
import struct
import sys
import tempfile
import time
import unittest
from array import array

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import csvdata  # noqa: E402
import store  # noqa: E402


def write(path, rows, header="Zeit;A;B", mode="w"):
    with open(path, mode, encoding="utf-8") as fh:
        if mode == "w":
            fh.write(header + "\n")
        for r in rows:
            fh.write(r + "\n")


class DecideTest(unittest.TestCase):
    def test_thresholds(self):
        G = store.GiB
        self.assertEqual(store.decide(2 * G, "auto", 1, 30, 100 * G), (True, "limit"))
        self.assertEqual(store.decide(G // 2, "auto", 1, 30, 1 * G), (True, "ram"))
        self.assertEqual(store.decide(G // 2, "auto", 1, 30, 100 * G), (False, "small"))
        self.assertEqual(store.decide(5 * G, "auto", None, None, G), (False, "small"))   # both thresholds off
        self.assertEqual(store.decide(1, "always"), (True, "always"))
        self.assertEqual(store.decide(9 * G, "never"), (False, "never"))


class WorkFileTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.work_root = tempfile.mkdtemp()
        os.environ["LOCALAPPDATA"] = self.work_root
        # two daily files with a shared time column, a gap and a missing value
        write(os.path.join(self.dir, "d1.csv"), [f"01.12.2026 {h:02d}:{m:02d}:00;{h * 60 + m};{(h * 60 + m) % 7}"
                                                 for h in range(24) for m in range(60)])
        rows = [f"02.12.2026 {h:02d}:{m:02d}:00;{h * 60 + m + 0.5};{'' if m == 30 else m % 5}"
                for h in range(24) for m in range(60) if not (5 <= h < 7)]
        write(os.path.join(self.dir, "d2.csv"), rows)

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)
        shutil.rmtree(self.work_root, ignore_errors=True)

    def load(self, mode):
        src = csvdata.CsvFolderSource()
        res = src.load(self.dir, storage={"mode": mode})
        return src, res

    def test_identical_to_memory(self):
        mem, rm = self.load("never")
        disk, rd = self.load("always")
        self.assertEqual(rm["storage"], "memory")
        self.assertEqual(rd["storage"], "disk")
        self.assertTrue(os.path.isdir(rd["workDir"]))
        for a, b in zip(mem.curves, disk.curves):
            self.assertEqual(a.name, b.name)
            self.assertEqual(array("d", a.t), array("d", b.t))
            self.assertEqual(array("d", a.v), array("d", b.v))
            ma, mb = a.meta(), b.meta()
            for k in ("n", "tmin", "tmax", "vmin", "vmax", "dt", "files"):
                self.assertEqual(ma[k], mb[k], k)
        work = rd["workDir"]
        disk.close()
        self.assertFalse(os.path.exists(work), "work directory must be deleted")

    def test_blocks_of_a_large_file(self):
        """A large file is written to the work file in blocks of rows - result identical to memory mode."""
        old = csvdata.SINK_ROWS
        csvdata.SINK_ROWS = 300                          # many small blocks
        try:
            mem, _ = self.load("never")
            disk, _ = self.load("always")
            for a, b in zip(mem.curves, disk.curves):
                self.assertEqual(array("d", a.t), array("d", b.t))
                self.assertEqual(array("d", a.v), array("d", b.v))
            self.assertEqual(len({c.tkey for c in disk.curves}), len({c.tkey for c in mem.curves}))
            disk.close()
        finally:
            csvdata.SINK_ROWS = old

    def test_window_and_raw(self):
        disk, _ = self.load("always")
        c = disk.curves[0]
        n, kind, w = struct.unpack("<IId", c.window(c.t[0], c.t[c.n - 1], 1000)[:16])
        self.assertEqual(kind, 0)                         # few values: raw
        self.assertEqual(n, c.n)
        body, count = c.raw(c.t[0], c.t[0] + 3600_000)
        self.assertEqual(count, 61)
        vals = struct.unpack(f"<{count}d", body[16 + 8 * count:])
        self.assertEqual(vals[:3], (0.0, 1.0, 2.0))
        none, cnt = c.raw(c.t[0], c.t[c.n - 1], limit=10)
        self.assertIsNone(none)
        self.assertEqual(cnt, c.n)
        disk.close()

    def test_block_with_context(self):
        disk, _ = self.load("always")
        c = disk.curves[0]
        n, o0, o1, _z = struct.unpack("<IIII", c.block(10, 20)[:16])
        self.assertEqual((n, o0, o1), (12, 1, 11))        # one neighbour on each side
        n, o0, o1, _z = struct.unpack("<IIII", c.block(10, 20, margin=5 * 60_000)[:16])
        self.assertEqual((n, o0, o1), (22, 6, 16))        # 5 values margin (1-minute grid) + neighbour
        body = c.block(0, c.n)
        n, o0, o1, _z = struct.unpack("<IIII", body[:16])
        self.assertEqual((n, o0, o1), (c.n, 0, c.n))      # whole curve: no neighbours to add
        disk.close()

    def test_raw_limit_fixed_per_data_set(self):
        try:
            fixed = store.fix_raw_limit()
            self.assertEqual(store.raw_limit(), fixed)            # stays the same while free memory changes
            self.assertEqual(store.raw_limit(0), store.RAW_MIN)   # an explicit value still counts (tests)
        finally:
            store._FIXED_LIMIT = None

    def test_raw_limit_follows_memory(self):
        self.assertEqual(store.raw_limit(0), store.RAW_MIN)
        self.assertEqual(store.raw_limit(1 * store.GiB), store.RAW_MIN)
        self.assertEqual(store.raw_limit(1000 * store.GiB), store.RAW_MAX)
        self.assertGreater(store.raw_limit(8 * store.GiB), store.RAW_MIN)

    def test_levels_keep_extremes(self):
        n = 200_000
        t = array("d", (i * 1000.0 for i in range(n)))
        v = array("d", (float(i % 1000) for i in range(n)))
        v[123_457] = 1e6
        v[150_001] = -5.0
        v[160_000] = float("nan")
        L = store.Levels(t, v, 1000.0)
        self.assertEqual(L.value_range(), (-5.0, 1e6))
        lvl = L.pick(L.w0 * 4)
        self.assertIsNotNone(lvl)
        self.assertEqual(max(lvl["mx"]), 1e6)
        self.assertEqual(min(lvl["mn"]), -5.0)


class ParallelWorkFileTest(unittest.TestCase):
    """Work file + several processes: the blocks go to disk in file order and give the same curves."""

    def test_parallel_blocks_equal_memory(self):
        import parallel
        d = tempfile.mkdtemp()
        work_root = tempfile.mkdtemp()
        os.environ["LOCALAPPDATA"] = work_root
        old = parallel.MIN_FILE_BYTES, parallel.SINK_BLOCK_BYTES
        try:
            rows = [f"{1 + i // 86400 % 28:02d}.12.2026 {i // 3600 % 24:02d}:{i // 60 % 60:02d}:{i % 60:02d};"
                    f"{i % 1000};{(i * 7) % 13 / 4};{i}" for i in range(60_000)]
            write(os.path.join(d, "big.csv"), rows, header="Zeit;A;B;C")
            parallel.MIN_FILE_BYTES, parallel.SINK_BLOCK_BYTES = 256 << 10, 512 << 10
            mem = csvdata.CsvFolderSource()
            mem.load(d, storage={"mode": "never"})
            disk = csvdata.CsvFolderSource()
            res = disk.load(d, storage={"mode": "always"}, workers=2)
            self.assertIn(csvdata.t("srv.par.done", n=2), res["files"][0]["format"])   # two processes
            self.assertEqual(len(mem.curves), len(disk.curves))
            for x, y in zip(mem.curves, disk.curves):
                self.assertEqual(array("d", x.t), array("d", y.t), x.name)
                self.assertEqual(array("d", x.v), array("d", y.v), x.name)
            disk.close()
        finally:
            parallel.MIN_FILE_BYTES, parallel.SINK_BLOCK_BYTES = old
            shutil.rmtree(d, ignore_errors=True)
            shutil.rmtree(work_root, ignore_errors=True)


class ParallelFilesTest(unittest.TestCase):
    """Many small files: read at the same time on several processes, same result as one after another."""

    def test_many_files_parallel(self):
        d = tempfile.mkdtemp()
        try:
            for k in range(5):
                rows = [f"{k + 1:02d}.12.2026 {h:02d}:{m:02d}:00;{(k * 60 + m) % 17};{h * m}" for h in range(24)
                        for m in range(60)]
                write(os.path.join(d, f"tag{k}.csv"), rows, header="Zeit;A;B")
            one = csvdata.CsvFolderSource()
            one.load(d, storage={"mode": "never"})
            many = csvdata.CsvFolderSource()
            res = many.load(d, workers=2, storage={"mode": "never"})
            self.assertIn(csvdata.t("srv.par.files", n=2), res["files"][0]["format"])
            for x, y in zip(one.curves, many.curves):
                self.assertEqual((x.name, array("d", x.t), array("d", x.v)), (y.name, array("d", y.t), array("d", y.v)))
        finally:
            shutil.rmtree(d, ignore_errors=True)


class LiveTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.work_root = tempfile.mkdtemp()
        os.environ["LOCALAPPDATA"] = self.work_root
        self.path = os.path.join(self.dir, "logger.csv")
        write(self.path, [f"01.12.2026 00:{m:02d}:00;{m};{2 * m}" for m in range(10)])

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)
        shutil.rmtree(self.work_root, ignore_errors=True)

    def check(self, mode):
        src = csvdata.CsvFolderSource()
        src.load(self.dir, storage={"mode": mode})
        self.assertEqual(csvdata.poll(src), {"changed": []})
        time.sleep(0.01)
        write(self.path, [f"01.12.2026 00:{m:02d}:00;{m};{2 * m}" for m in range(10, 15)], mode="a")
        res = csvdata.poll(src)
        self.assertEqual([m["n"] for m in res["changed"]], [15, 15])
        write(os.path.join(self.dir, "logger2.csv"), [f"01.12.2026 01:{m:02d}:00;{m};{2 * m}" for m in range(3)])
        res = csvdata.poll(src)
        self.assertEqual([m["n"] for m in res["changed"]], [18, 18])
        self.assertEqual(list(src.curves[1].v)[-3:], [0.0, 2.0, 4.0])
        self.assertEqual(len({c.tkey for c in src.curves}), 1, "shared time axis is kept")
        write(self.path, ["01.12.2026 00:00:00;1;1"])     # file rewritten (shorter)
        self.assertEqual(csvdata.poll(src), {"reload": True})
        src.close()

    def test_memory(self):
        self.check("never")

    def test_work_file(self):
        self.check("always")


class CleanupTest(unittest.TestCase):
    def test_stale_directories_are_removed(self):
        root = tempfile.mkdtemp()
        try:
            stale = os.path.join(root, "999999-old")      # no such process
            os.makedirs(stale)
            open(os.path.join(stale, "c1.t"), "wb").close()
            own = store.WorkDir(root)
            self.assertEqual(store.cleanup_stale(root), 1)
            self.assertFalse(os.path.exists(stale))
            self.assertTrue(os.path.exists(own.path), "own session stays")
            own.close()
        finally:
            shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
