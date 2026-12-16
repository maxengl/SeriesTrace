# SPDX-License-Identifier: MIT
"""Security of the local API: session key, host and origin checks."""
import http.client
import os
import sys
import threading
import unittest
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import app  # noqa: E402


class ApiSecurityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def req(self, method, path, headers=None, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": f"127.0.0.1:{self.port}"}
        h.update(headers or {})
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, data

    def test_page_needs_token(self):
        self.assertEqual(self.req("GET", "/")[0], 403)
        st, data = self.req("GET", "/?t=" + app.TOKEN)
        self.assertEqual(st, 200)
        self.assertIn(app.TOKEN.encode(), data)              # the key is part of the page
        self.assertNotIn(b"__ST_TOKEN__", data)

    def test_api_needs_token(self):
        self.assertEqual(self.req("GET", "/api/info")[0], 403)
        self.assertEqual(self.req("POST", "/api/heartbeat", body=b"{}")[0], 403)
        self.assertEqual(self.req("GET", "/api/info", {"X-SeriesTrace-Token": "falsch"})[0], 403)
        self.assertEqual(self.req("GET", "/api/info", {"X-SeriesTrace-Token": app.TOKEN})[0], 200)

    def test_foreign_origin_and_host_rejected(self):
        ok = {"X-SeriesTrace-Token": app.TOKEN}
        self.assertEqual(self.req("GET", "/api/info", {**ok, "Origin": "https://example.com"})[0], 403)
        self.assertEqual(self.req("GET", "/api/info", {**ok, "Host": "example.com"})[0], 403)
        self.assertEqual(self.req("GET", "/api/info", {**ok, "Origin": f"http://127.0.0.1:{self.port}"})[0], 200)

    def test_export_in_parts_via_temporary_file(self):
        import json
        import tempfile
        ok = {"X-SeriesTrace-Token": app.TOKEN, "Content-Type": "application/json"}
        post = lambda b: self.req("POST", "/api/export_part", ok, json.dumps(b).encode())
        code, body = post({"op": "start"})[:2]
        self.assertEqual(code, 200)
        eid = json.loads(body)["id"]
        self.assertEqual(post({"op": "append", "id": eid, "content": "a;b\r\n"})[0], 200)
        self.assertEqual(post({"op": "append", "id": "unknown", "content": "x"})[0], 404)   # only own parts
        target = os.path.join(tempfile.mkdtemp(), "out.csv")
        old = app.choose_save_file
        app.choose_save_file = lambda *a: target                 # stands in for the save dialog
        try:
            code, body = post({"op": "finish", "id": eid, "filename": "out.csv"})[:2]
        finally:
            app.choose_save_file = old
        self.assertEqual(json.loads(body)["path"], target)
        with open(target, encoding="utf-8-sig") as fh:
            self.assertEqual(fh.read(), "a;b\n")
        os.remove(target)
        eid = json.loads(post({"op": "start"})[1])["id"]
        self.assertEqual(post({"op": "discard", "id": eid})[0], 200)
        self.assertNotIn(eid, app.EXPORT_TMP)

    def test_static_files_without_token(self):
        self.assertEqual(self.req("GET", "/js/util.js")[0], 200)
        self.assertEqual(self.req("GET", "/../app.py")[0], 404)


if __name__ == "__main__":
    unittest.main()


class WorkspaceNameTest(unittest.TestCase):
    """Work states are stored by plain name only - no path tricks."""

    def test_names(self):
        import app as _app
        ok = _app._ws_path("Wochenauswertung 12")
        self.assertTrue(ok.endswith("Wochenauswertung 12.seriestrace"))
        for bad in ("", "..\\x", "../x", "a/b", "C:x", ".hidden", "x" * 81, 'a"b', "a|b"):
            with self.assertRaises(ValueError, msg=bad):
                _app._ws_path(bad)
