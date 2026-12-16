# SPDX-License-Identifier: MIT
"""SBOM creation from a program folder (tools/make_sbom.py)."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(__file__), "..")


class SbomTest(unittest.TestCase):
    def test_files_and_components(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "_internal"))
            for f in ("SeriesTrace.exe", "_internal/python312.dll", "_internal/libcrypto-3.dll", "_internal/x.js"):
                with open(os.path.join(d, f), "w") as fh:
                    fh.write("x")
            out = os.path.join(d, "sbom.cdx.json")
            subprocess.run([sys.executable, os.path.join(ROOT, "tools", "make_sbom.py"), d, "--version", "9.9.9",
                            "--out", out], check=True, capture_output=True)
            with open(out, encoding="utf-8") as fh:
                bom = json.load(fh)
            self.assertEqual(bom["metadata"]["component"]["version"], "9.9.9")
            files = {c["name"] for c in bom["components"] if c["type"] == "file"}
            self.assertEqual(files, {"SeriesTrace.exe", "_internal/python312.dll", "_internal/libcrypto-3.dll",
                                     "_internal/x.js"})
            libs = {c["name"]: c for c in bom["components"] if c["type"] == "library"}
            self.assertEqual(libs["CPython"]["version"], "%d.%d.%d" % sys.version_info[:3])
            self.assertTrue(libs["CPython"]["cpe"].startswith("cpe:2.3:a:python:python:"))
            self.assertIn("OpenSSL", libs)
            self.assertTrue(all(len(c["hashes"][0]["content"]) == 64 for c in bom["components"] if c["type"] == "file"))


if __name__ == "__main__":
    unittest.main()
