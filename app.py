# SPDX-License-Identifier: MIT
"""
SeriesTrace - show, analyse and export time series from CSV files.
Local web server + start in the browser's app mode.

Start:  python app.py [--folder PATH] [--port 8765] [--no-browser]

Python standard library only (http.server, tkinter for file dialogs).
The server listens on 127.0.0.1 only (not reachable from the network).
"""

from __future__ import annotations

import argparse
import base64
import hmac
import json
import os
import shutil
import pathlib
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import parallel
import csvdata
import store
import texts
from texts import t
from csvdata import CsvFolderSource, LoadCancelled, preview_file

APP_NAME = "SeriesTrace"
VERSION = "3.9.0"

BASE_DIR = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
WEB_DIR = os.path.join(BASE_DIR, "web")
CONF_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~/.config"), APP_NAME)
SETTINGS_FILE = os.path.join(CONF_DIR, "settings.json")

STORE = CsvFolderSource()          # current data source (later e.g. also a database)
STORE_LOCK = threading.Lock()
EXPORT_TMP: dict[str, str] = {}   # large exports in progress: id -> temporary file in the work folder
EXPORT_DIR = None                 # store.WorkDir for those files, created on first use
DIALOG_LOCK = threading.Lock()
STATE = {"last_beat": None, "bye_at": None, "server": None}
PDF_TEMP: dict = {}
PROGRESS = {"active": False, "phase": "", "pct": 0, "file": "", "index": 0, "count": 0}
CANCEL = threading.Event()           # "Cancel" while loading
# Session key: only the app window knows it (it is part of its address and of the page). Every request to the
# API must send it - other web pages in the browser cannot trigger anything this way (CSRF).
TOKEN = secrets.token_urlsafe(24)
def denied_page() -> str:
    """Page shown for a window address without a valid session key (e.g. an old bookmark)."""
    return ("<!doctype html><meta charset=utf-8><title>SeriesTrace</title><body style='font:15px system-ui;"
            f"padding:40px'><h2>{t('srv.denied.title')}</h2><p>{t('srv.denied.text')}</p>")

MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".ico": "image/x-icon",
        ".png": "image/png"}


# ---------------------------------------------------------------- settings
def load_settings() -> dict:
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def save_settings(data: dict) -> None:
    os.makedirs(CONF_DIR, exist_ok=True)
    tmp = SETTINGS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, SETTINGS_FILE)


# ---------------------------------------------------------------- saved work states ("Arbeitsstände")
WS_DIR = os.path.join(CONF_DIR, "workspaces")
WS_EXT = ".seriestrace"


def _ws_path(name: str) -> str:
    """File of a saved work state in the program's own folder. Only plain names are accepted (no paths)."""
    name = (name or "").strip()
    if not name or len(name) > 80 or any(ch in name for ch in '\\/:*?"<>|') or name.startswith("."):
        raise ValueError("invalid name")
    path = os.path.normpath(os.path.join(WS_DIR, name + WS_EXT))
    if os.path.dirname(path) != os.path.normpath(WS_DIR):
        raise ValueError("invalid name")
    return path


def ws_list() -> list:
    """Saved work states, newest first, with a short summary for the selection list."""
    out = []
    try:
        names = [f for f in os.listdir(WS_DIR) if f.lower().endswith(WS_EXT)]
    except OSError:
        return out
    for f in names:
        path = os.path.join(WS_DIR, f)
        try:
            st = os.stat(path)
            with open(path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, ValueError):
            continue
        folder = data.get("folder") or ""
        out.append({"name": f[: -len(WS_EXT)], "modified": st.st_mtime * 1000, "saved": data.get("saved"),
                    "folder": folder, "folderExists": bool(folder) and os.path.isdir(folder),
                    "curves": len(data.get("curves") or [])})
    out.sort(key=lambda x: x["modified"], reverse=True)
    return out


# ---------------------------------------------------------------- dialogs (tkinter)
def _tk_root():
    import tkinter as tk
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    root.update()
    return root


def choose_folder(initial: str | None) -> str | None:
    from tkinter import filedialog
    with DIALOG_LOCK:
        root = _tk_root()
        try:
            path = filedialog.askdirectory(parent=root, title=t("srv.dlg.chooseFolder"),
                                           initialdir=initial or os.path.expanduser("~"),
                                           mustexist=True)
        finally:
            root.destroy()
    return os.path.normpath(path) if path else None


FILE_TYPES = {   # kind -> (extension, text key of the file type, pattern)
    "csv": (".csv", "srv.dlg.csv", "*.csv"),
    "png": (".png", "srv.dlg.png", "*.png"),
    "pdf": (".pdf", "srv.dlg.pdf", "*.pdf"),
    "seriestrace": (".seriestrace", "srv.dlg.ws", "*.seriestrace"),
}


def _file_types(kind: str, default: str):
    """(extension, file type list for tkinter) in the current language."""
    ext, key, pattern = FILE_TYPES.get(kind, FILE_TYPES[default])
    return ext, [(t(key), pattern), (t("srv.dlg.allFiles"), "*.*")]


def choose_open_file(kind: str, initial_dir: str | None) -> str | None:
    from tkinter import filedialog
    _ext, types = _file_types(kind, "seriestrace")
    with DIALOG_LOCK:
        root = _tk_root()
        try:
            path = filedialog.askopenfilename(parent=root, title=t("srv.dlg.open"), filetypes=types,
                                              initialdir=initial_dir or os.path.expanduser("~"))
        finally:
            root.destroy()
    return os.path.normpath(path) if path else None


def render_pdf(html: str, out_path: str) -> None:
    """Print HTML to PDF with Edge/Chrome in the background (no extra library needed)."""
    exe = _find_browser()
    if not exe:
        raise RuntimeError(t("srv.noBrowser"))
    tmp = tempfile.mkdtemp(prefix="seriestrace_pdf_")
    try:
        src = os.path.join(tmp, "bericht.html")
        with open(src, "w", encoding="utf-8") as fh:
            fh.write(html)
        cmd = [exe, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", "--no-first-run",
               f"--user-data-dir={os.path.join(tmp, 'profil')}", f"--print-to-pdf={out_path}",
               "--virtual-time-budget=4000", pathlib.Path(src).as_uri()]
        if os.name != "nt" and hasattr(os, "geteuid") and os.geteuid() == 0:
            cmd.insert(1, "--no-sandbox")
        flags = 0x08000000 if os.name == "nt" else 0          # CREATE_NO_WINDOW
        subprocess.run(cmd, timeout=120, check=False, creationflags=flags,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if not os.path.isfile(out_path) or os.path.getsize(out_path) == 0:
            raise RuntimeError(t("srv.pdfFailed"))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def choose_save_file(suggested: str, initial_dir: str | None, kind: str = "csv") -> str | None:
    from tkinter import filedialog
    ext, types = _file_types(kind, "csv")
    with DIALOG_LOCK:
        root = _tk_root()
        try:
            path = filedialog.asksaveasfilename(
                parent=root, title=t("srv.dlg.saveAs"), initialfile=suggested,
                initialdir=initial_dir or os.path.expanduser("~"), defaultextension=ext,
                filetypes=types)
        finally:
            root.destroy()
    return os.path.normpath(path) if path else None


# ---------------------------------------------------------------- HTTP handler
class Handler(BaseHTTPRequestHandler):
    server_version = f"{APP_NAME}/{VERSION}"

    def log_message(self, fmt, *args):  # quiet
        pass

    # helpers
    def _send(self, code: int, body: bytes, ctype: str):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code: int = 200):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8")

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        return json.loads(self.rfile.read(n).decode("utf-8"))

    def _local_only(self) -> bool:
        # Protection against requests from other web pages: Host header (DNS rebinding) and - if present - Origin
        host = (self.headers.get("Host") or "").split(":")[0]
        if host not in ("127.0.0.1", "localhost"):
            return False
        origin = self.headers.get("Origin")
        if origin and origin != "null":
            o = urlparse(origin)
            if o.scheme != "http" or o.hostname not in ("127.0.0.1", "localhost"):
                return False
        return True

    def _token_ok(self, query: str = "") -> bool:
        """Session key from the header X-SeriesTrace-Token (or ?t= for sendBeacon / the window address)."""
        tok = self.headers.get("X-SeriesTrace-Token") or parse_qs(query).get("t", [""])[0]
        return hmac.compare_digest(tok.encode(), TOKEN.encode())

    # GET
    def do_GET(self):
        if not self._local_only():
            return self._send(403, b"Forbidden", "text/plain")
        url = urlparse(self.path)
        p = url.path
        if p.startswith("/api/") and not self._token_ok(url.query):
            return self._json({"error": t("srv.denied")}, 403)
        if p in ("/", "", "/index.html"):           # the page contains the key -> only with a valid address
            if not self._token_ok(url.query):
                return self._send(403, denied_page().encode("utf-8"), "text/html; charset=utf-8")
            with open(os.path.join(WEB_DIR, "index.html"), "rb") as fh:
                page = fh.read().replace(b"__ST_TOKEN__", TOKEN.encode())
            return self._send(200, page, "text/html; charset=utf-8")
        if p == "/api/settings":
            return self._json(load_settings())
        if p == "/api/ws/list":
            return self._json({"items": ws_list(), "dir": WS_DIR})
        if p == "/api/progress":
            return self._json(PROGRESS)
        if p == "/api/info":
            return self._json({"name": APP_NAME, "version": VERSION, "system": parallel.info()})
        if p in ("/api/window", "/api/raw", "/api/count", "/api/block"):   # work-file curves: parts only
            return self._range(p, parse_qs(url.query))
        if p == "/api/series":
            q = parse_qs(url.query)
            try:
                cid = int(q.get("id", ["-1"])[0])
                part = q.get("part", ["tv"])[0]
                if part not in ("t", "v", "tv"):
                    part = "tv"
                start = int(q.get("from", ["0"])[0])
                with STORE_LOCK:
                    curve = STORE.curves[cid]
                    body = curve.to_bytes(part, start)
            except (ValueError, IndexError):
                return self._json({"error": t("srv.unknownCurve")}, 404)
            return self._send(200, body, "application/octet-stream")
        # static files
        rel = "index.html" if p in ("/", "") else p.lstrip("/")
        full = os.path.normpath(os.path.join(WEB_DIR, rel))
        if not full.startswith(os.path.normpath(WEB_DIR)) or not os.path.isfile(full):
            return self._send(404, b"Not found", "text/plain")
        with open(full, "rb") as fh:
            data = fh.read()
        self._send(200, data, MIME.get(os.path.splitext(full)[1].lower(), "application/octet-stream"))

    def _range(self, p: str, q: dict):
        """Window (drawing) or raw values (analysis/export) of a work-file curve."""
        try:
            cid = int(q.get("id", ["-1"])[0])
            if p == "/api/block":                      # block-wise calculation: by index
                i0, i1 = int(q.get("i0", ["0"])[0]), int(q.get("i1", ["0"])[0])
                margin = max(0.0, float(q.get("m", ["0"])[0]))
                with STORE_LOCK:
                    curve = STORE.curves[cid]
                    if not hasattr(curve, "block"):
                        return self._json({"error": t("srv.curveInMemory")}, 400)
                    body = curve.block(i0, i1, margin)
                return self._send(200, body, "application/octet-stream")
            t0, t1 = float(q.get("t0", ["nan"])[0]), float(q.get("t1", ["nan"])[0])
            if not (t0 <= t1):
                raise ValueError
            with STORE_LOCK:
                curve = STORE.curves[cid]
                if not hasattr(curve, "window"):
                    return self._json({"error": t("srv.curveInMemory")}, 400)
                if p == "/api/count":                  # how many values a range holds (and the raw limit)
                    i0, i1 = curve.index_range(t0, t1)
                    return self._json({"i0": i0, "i1": i1, "limit": store.raw_limit(), "block": store.BLOCK_VALUES})
                if p == "/api/window":
                    body = curve.window(t0, t1, int(q.get("px", ["1000"])[0]))
                else:
                    body, count = curve.raw(t0, t1)
                    if body is None:
                        return self._json({"error": "too_many", "count": count, "limit": store.raw_limit()})   # 200: an expected answer
        except (ValueError, IndexError):
            return self._json({"error": t("srv.unknownRange")}, 404)
        return self._send(200, body, "application/octet-stream")

    def _workspace(self, p: str, body: dict):
        """Work states in the program's own folder: read / save / delete by name."""
        try:
            path = _ws_path(body.get("name"))
        except ValueError:
            return self._json({"error": t("srv.badName")}, 400)
        try:
            if p == "/api/ws/read":
                with open(path, "r", encoding="utf-8") as fh:
                    content = fh.read()
                folder = (json.loads(content).get("folder") or "")
                return self._json({"path": path, "content": content, "folderExists": bool(folder) and os.path.isdir(folder)})
            if p == "/api/ws/save":
                if os.path.exists(path) and not body.get("overwrite"):
                    return self._json({"exists": True})
                content = body.get("content") or ""
                json.loads(content)                       # only valid JSON is written
                os.makedirs(WS_DIR, exist_ok=True)
                tmp = path + ".tmp"
                with open(tmp, "w", encoding="utf-8") as fh:
                    fh.write(content)
                os.replace(tmp, path)
                return self._json({"path": path})
            if p == "/api/ws/delete":
                os.remove(path)
                return self._json({"ok": True})
        except FileNotFoundError:
            return self._json({"error": t("srv.notFound")}, 404)
        except (OSError, ValueError) as exc:
            return self._json({"error": str(exc)}, 400)
        return self._json({"error": t("srv.unknown")}, 404)

    # POST
    def do_POST(self):
        if not self._local_only():
            return self._send(403, b"Forbidden", "text/plain")
        url = urlparse(self.path)
        p = url.path
        if not self._token_ok(url.query):
            return self._json({"error": t("srv.denied")}, 403)
        try:
            body = self._body()
        except ValueError:
            return self._json({"error": t("srv.badRequest")}, 400)

        if p == "/api/heartbeat":
            STATE["last_beat"] = time.time()
            STATE["bye_at"] = None
            return self._json({"ok": True})
        if p == "/api/bye":
            STATE["bye_at"] = time.time()
            return self._json({"ok": True})
        if p == "/api/settings":
            save_settings(body)
            texts.set_language(body.get("language"))
            return self._json({"ok": True})
        if p == "/api/choose_folder":
            try:
                path = choose_folder(body.get("initial"))
            except Exception as exc:  # e.g. tkinter not available
                return self._json({"error": t("srv.folderDialogFailed", msg=exc)}, 500)
            return self._json({"path": path})
        if p == "/api/open":
            folder = body.get("folder") or ""
            t0 = time.time()
            CANCEL.clear()
            store.fix_raw_limit()                      # one limit for this data set (see store.fix_raw_limit)
            PROGRESS.update({"active": True, "phase": "scan", "pct": 0, "file": "", "index": 0, "count": 0})
            try:
                with STORE_LOCK:
                    res = STORE.load(folder, bool(body.get("recursive")), body.get("options") or {},
                                     body.get("exclude") or [], body.get("pattern") or "",
                                     progress=PROGRESS.update, cancel=CANCEL.is_set,
                                     workers=_workers(body.get("perf")),
                                     storage=body.get("storage") if isinstance(body.get("storage"), dict) else {})
            except LoadCancelled:
                PROGRESS["active"] = False
                return self._json({"cancelled": True})
            except Exception as exc:
                PROGRESS["active"] = False
                return self._json({"error": str(exc)}, 400)
            PROGRESS.update({"active": False, "pct": 100})
            res["seconds"] = round(time.time() - t0, 2)
            return self._json(res)
        if p == "/api/live":                   # live mode: take over appended data / new files
            try:
                with STORE_LOCK:
                    return self._json(csvdata.poll(STORE))
            except Exception as exc:
                return self._json({"error": str(exc)}, 500)
        if p == "/api/cancel":
            CANCEL.set()
            return self._json({"ok": True})
        if p == "/api/preview":
            try:
                folder = os.path.abspath(body.get("folder") or "")
                full = os.path.normpath(os.path.join(folder, body.get("file") or ""))
                if not full.startswith(folder) or not os.path.isfile(full):
                    raise FileNotFoundError(t("srv.fileNotFound"))
                return self._json(preview_file(full, body.get("options") or {}))
            except Exception as exc:
                return self._json({"error": str(exc)}, 400)
        if p.startswith("/api/ws/"):
            return self._workspace(p, body)
        if p == "/api/open_file":
            try:
                path = choose_open_file(body.get("kind") or "seriestrace", body.get("initialDir"))
                if not path:
                    return self._json({"path": None})
                with open(path, "r", encoding="utf-8") as fh:
                    content = fh.read()
                folder = ""
                if (body.get("kind") or "seriestrace") == "seriestrace":
                    try:
                        folder = json.loads(content).get("folder") or ""
                    except ValueError:
                        pass
                return self._json({"path": path, "content": content,
                                   "folderExists": bool(folder) and os.path.isdir(folder)})
            except Exception as exc:
                return self._json({"error": t("srv.openFailed", msg=exc)}, 500)
        if p == "/api/pdf_render":            # step 1: create the PDF (loading indicator is shown)
            try:
                fd, tmp = tempfile.mkstemp(prefix="seriestrace_", suffix=".pdf")
                os.close(fd)
                render_pdf(body.get("html") or "", tmp)
                token = os.path.basename(tmp)
                PDF_TEMP[token] = tmp
                return self._json({"token": token, "size": os.path.getsize(tmp)})
            except Exception as exc:
                return self._json({"error": str(exc)}, 500)
        if p == "/api/pdf_save":              # step 2: choose where to save it
            tmp = PDF_TEMP.pop(body.get("token") or "", None)
            if not tmp or not os.path.isfile(tmp):
                return self._json({"error": t("srv.pdfNotFound")}, 404)
            try:
                path = choose_save_file(body.get("filename") or "Bericht.pdf", body.get("initialDir"), "pdf")
                if not path:
                    return self._json({"path": None})
                shutil.move(tmp, path)
                return self._json({"path": path})
            except Exception as exc:
                return self._json({"error": str(exc)}, 500)
            finally:
                if os.path.isfile(tmp):
                    os.remove(tmp)
        if p == "/api/export_part":                   # large export: parts go to a temporary file first
            return self._export_part(body)
        if p == "/api/save":
            content = body.get("content", "")
            kind = body.get("kind") or "csv"
            try:
                path = choose_save_file(body.get("filename") or "export.csv", body.get("initialDir"), kind)
            except Exception as exc:
                return self._json({"error": t("srv.saveDialogFailed", msg=exc)}, 500)
            if not path:
                return self._json({"path": None})
            try:
                if kind == "png":
                    with open(path, "wb") as fh:
                        fh.write(base64.b64decode(content))
                else:
                    with open(path, "w", encoding="utf-8-sig", newline="") as fh:
                        fh.write(content)
            except (OSError, ValueError) as exc:
                return self._json({"error": t("srv.saveFailed", msg=exc)}, 500)
            return self._json({"path": path})
        return self._json({"error": t("srv.unknownEndpoint")}, 404)

    def _export_part(self, body: dict):
        """Large export in parts: "start" creates a temporary file in the work folder, "append" adds a part,
        "finish" asks for the place to save it (save dialog) and moves the file there, "discard" deletes it.
        So the save dialog comes at the end, as for small exports, and nothing is written to a place the user
        chose before the file is complete."""
        op, eid = body.get("op"), body.get("id")
        if op == "start":
            global EXPORT_DIR
            if EXPORT_DIR is None:
                EXPORT_DIR = store.WorkDir()           # removed on exit; leftovers of crashed runs by cleanup_stale
            eid = secrets.token_hex(8)
            path = EXPORT_DIR.new_file(".csv.part")
            with open(path, "w", encoding="utf-8-sig", newline="") as fh:
                fh.write("")                           # only the byte order mark, so Excel reads umlauts
            EXPORT_TMP[eid] = path
            return self._json({"id": eid})
        path = EXPORT_TMP.get(eid)
        if not path:                                   # only files that this session started
            return self._json({"error": t("srv.saveFailed", msg="id")}, 404)
        if op == "append":
            try:
                with open(path, "a", encoding="utf-8", newline="") as fh:
                    fh.write(body.get("content", ""))
            except (OSError, ValueError) as exc:
                return self._json({"error": t("srv.saveFailed", msg=exc)}, 500)
            return self._json({"ok": True})
        if op == "discard":
            EXPORT_TMP.pop(eid, None)
            try:
                os.remove(path)
            except OSError:
                pass
            return self._json({"ok": True})
        if op == "finish":
            try:
                target = choose_save_file(body.get("filename") or "export.csv", body.get("initialDir"), "csv")
            except Exception as exc:
                return self._json({"error": t("srv.saveDialogFailed", msg=exc)}, 500)
            if not target:                             # save dialog cancelled: the temporary file goes
                EXPORT_TMP.pop(eid, None)
                try:
                    os.remove(path)
                except OSError:
                    pass
                return self._json({"path": None})
            try:
                if os.path.exists(target):             # the dialog has asked whether to replace it
                    os.remove(target)
                shutil.move(path, target)              # also across drives (copy, then delete)
            except OSError as exc:
                return self._json({"error": t("srv.saveFailed", msg=exc)}, 500)
            EXPORT_TMP.pop(eid, None)
            return self._json({"path": target})
        return self._json({"error": t("srv.unknownEndpoint")}, 404)


# ---------------------------------------------------------------- start the browser
def _find_browser() -> str | None:
    cands = []
    if os.name == "nt":
        for env in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
            base = os.environ.get(env)
            if base:
                cands += [os.path.join(base, r"Microsoft\Edge\Application\msedge.exe"),
                          os.path.join(base, r"Google\Chrome\Application\chrome.exe")]
    for name in ("msedge", "microsoft-edge", "google-chrome", "chromium", "chromium-browser", "chrome"):
        w = shutil.which(name)
        if w:
            cands.append(w)
    return next((c for c in cands if c and os.path.isfile(c)), None)


def open_app_window(url: str) -> subprocess.Popen | None:
    exe = _find_browser()
    if exe:
        profile = os.path.join(CONF_DIR, "browser-profile")
        os.makedirs(profile, exist_ok=True)
        try:
            return subprocess.Popen([exe, f"--app={url}", f"--user-data-dir={profile}",
                                     "--no-first-run", "--no-default-browser-check",
                                     "--window-size=1500,950"])
        except OSError:
            pass
    webbrowser.open(url)
    return None


def _free_port(preferred: int) -> int:
    for port in (preferred, 0):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if os.name != "nt":      # reuse a port in TIME_WAIT state (not needed on Windows)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    raise RuntimeError("Kein freier Port gefunden")


def _watchdog(proc: subprocess.Popen | None):
    """Stops the server when the app window was closed."""
    started = time.time()
    while True:
        time.sleep(2)
        now = time.time()
        if proc is not None and proc.poll() is not None:
            if now - started < 15:
                # the browser handed over to an existing process -> use the heartbeat
                proc = None
            else:
                break
        bye = STATE["bye_at"]
        if bye and now - bye > 6:          # window closed (no reload)
            break
        beat = STATE["last_beat"]
        if beat and now - beat > 240:      # no sign of life any more
            break
    srv = STATE["server"]
    if srv:
        srv.shutdown()


def _workers(perf) -> int:
    """Setting "Use several cores" -> number of helper processes (1 = off, default)."""
    perf = perf if isinstance(perf, dict) else {}
    if not perf.get("parallel"):
        return 1
    return parallel.effective_workers(perf.get("cores"))


def main():
    ap = argparse.ArgumentParser(description=APP_NAME)
    ap.add_argument("--folder", help=t("srv.arg.folder"))
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true", help=t("srv.arg.noBrowser"))
    args = ap.parse_args()

    if args.folder:                       # open directly only when given explicitly (once)
        s = load_settings()
        s["openOnStart"] = os.path.abspath(args.folder)
        save_settings(s)

    texts.set_language(load_settings().get("language"))   # server texts in the language of the window
    store.cleanup_stale()                 # work directories left over after a crash
    port = _free_port(args.port)
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.daemon_threads = True
    STATE["server"] = srv
    url = f"http://127.0.0.1:{port}/?t={TOKEN}"
    print(t("srv.running", app=APP_NAME, version=VERSION, url=url))

    if not args.no_browser:
        proc = open_app_window(url)
        threading.Thread(target=_watchdog, args=(proc,), daemon=True).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
        with STORE_LOCK:
            STORE.close()                 # delete the work directory (large data sets)
        if EXPORT_DIR is not None:
            EXPORT_DIR.close()            # unfinished large exports


if __name__ == "__main__":
    import multiprocessing
    multiprocessing.freeze_support()      # needed for helper processes in the EXE (PyInstaller)
    main()
