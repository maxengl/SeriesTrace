# SPDX-License-Identifier: MIT
"""
SeriesTrace - Zeitreihen aus CSV-Dateien anzeigen, analysieren, exportieren.
Lokaler Webserver + Start im Browser-App-Modus.

Start:  python app.py [--folder PFAD] [--port 8765] [--no-browser]

Nur Python-Standardbibliothek (http.server, tkinter für Datei-Dialoge).
Der Server lauscht ausschließlich auf 127.0.0.1 (nicht im Netzwerk erreichbar).
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import pathlib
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
from csvdata import CsvFolderSource, LoadCancelled, preview_file

APP_NAME = "SeriesTrace"
VERSION = "3.3.0"

BASE_DIR = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
WEB_DIR = os.path.join(BASE_DIR, "web")
CONF_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~/.config"), APP_NAME)
SETTINGS_FILE = os.path.join(CONF_DIR, "settings.json")

STORE = CsvFolderSource()          # aktuelle Datenquelle (später z. B. auch Datenbank)
STORE_LOCK = threading.Lock()
DIALOG_LOCK = threading.Lock()
STATE = {"last_beat": None, "bye_at": None, "server": None}
PDF_TEMP: dict = {}
PROGRESS = {"active": False, "phase": "", "pct": 0, "file": "", "index": 0, "count": 0}
CANCEL = threading.Event()           # „Abbrechen“ während des Ladens

MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".ico": "image/x-icon",
        ".png": "image/png"}


# ---------------------------------------------------------------- Einstellungen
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


# ---------------------------------------------------------------- Dialoge (tkinter)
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
            path = filedialog.askdirectory(parent=root, title="Ordner mit CSV-Dateien wählen",
                                           initialdir=initial or os.path.expanduser("~"),
                                           mustexist=True)
        finally:
            root.destroy()
    return os.path.normpath(path) if path else None


FILE_TYPES = {
    "csv": (".csv", [("CSV-Datei", "*.csv"), ("Alle Dateien", "*.*")]),
    "png": (".png", [("PNG-Bild", "*.png"), ("Alle Dateien", "*.*")]),
    "pdf": (".pdf", [("PDF-Dokument", "*.pdf"), ("Alle Dateien", "*.*")]),
    "seriestrace": (".seriestrace", [("SeriesTrace-Arbeitsstand", "*.seriestrace"), ("Alle Dateien", "*.*")]),
}


def choose_open_file(kind: str, initial_dir: str | None) -> str | None:
    from tkinter import filedialog
    _ext, types = FILE_TYPES.get(kind, FILE_TYPES["seriestrace"])
    with DIALOG_LOCK:
        root = _tk_root()
        try:
            path = filedialog.askopenfilename(parent=root, title="Öffnen", filetypes=types,
                                              initialdir=initial_dir or os.path.expanduser("~"))
        finally:
            root.destroy()
    return os.path.normpath(path) if path else None


def render_pdf(html: str, out_path: str) -> None:
    """HTML mit Edge/Chrome im Hintergrund als PDF drucken (keine Zusatzbibliothek nötig)."""
    exe = _find_browser()
    if not exe:
        raise RuntimeError("Kein Edge/Chrome gefunden")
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
            raise RuntimeError("PDF konnte nicht erzeugt werden")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def choose_save_file(suggested: str, initial_dir: str | None, kind: str = "csv") -> str | None:
    from tkinter import filedialog
    ext, types = FILE_TYPES.get(kind, FILE_TYPES["csv"])
    with DIALOG_LOCK:
        root = _tk_root()
        try:
            path = filedialog.asksaveasfilename(
                parent=root, title="Speichern unter", initialfile=suggested,
                initialdir=initial_dir or os.path.expanduser("~"), defaultextension=ext,
                filetypes=types)
        finally:
            root.destroy()
    return os.path.normpath(path) if path else None


# ---------------------------------------------------------------- HTTP-Handler
class Handler(BaseHTTPRequestHandler):
    server_version = f"{APP_NAME}/{VERSION}"

    def log_message(self, fmt, *args):  # ruhig
        pass

    # Hilfsfunktionen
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
        # Schutz gegen Zugriffe fremder Webseiten (DNS-Rebinding / CSRF)
        host = (self.headers.get("Host") or "").split(":")[0]
        return host in ("127.0.0.1", "localhost")

    # GET
    def do_GET(self):
        if not self._local_only():
            return self._send(403, b"Forbidden", "text/plain")
        url = urlparse(self.path)
        p = url.path
        if p == "/api/settings":
            return self._json(load_settings())
        if p == "/api/progress":
            return self._json(PROGRESS)
        if p == "/api/info":
            return self._json({"name": APP_NAME, "version": VERSION, "system": parallel.info()})
        if p == "/api/series":
            q = parse_qs(url.query)
            try:
                cid = int(q.get("id", ["-1"])[0])
                part = q.get("part", ["tv"])[0]
                if part not in ("t", "v", "tv"):
                    part = "tv"
                with STORE_LOCK:
                    curve = STORE.curves[cid]
                    body = curve.to_bytes(part)
            except (ValueError, IndexError):
                return self._json({"error": "Unbekannte Kurve"}, 404)
            return self._send(200, body, "application/octet-stream")
        # statische Dateien
        rel = "index.html" if p in ("/", "") else p.lstrip("/")
        full = os.path.normpath(os.path.join(WEB_DIR, rel))
        if not full.startswith(os.path.normpath(WEB_DIR)) or not os.path.isfile(full):
            return self._send(404, b"Not found", "text/plain")
        with open(full, "rb") as fh:
            data = fh.read()
        self._send(200, data, MIME.get(os.path.splitext(full)[1].lower(), "application/octet-stream"))

    # POST
    def do_POST(self):
        if not self._local_only():
            return self._send(403, b"Forbidden", "text/plain")
        p = urlparse(self.path).path
        try:
            body = self._body()
        except ValueError:
            return self._json({"error": "Ungültige Anfrage"}, 400)

        if p == "/api/heartbeat":
            STATE["last_beat"] = time.time()
            STATE["bye_at"] = None
            return self._json({"ok": True})
        if p == "/api/bye":
            STATE["bye_at"] = time.time()
            return self._json({"ok": True})
        if p == "/api/settings":
            save_settings(body)
            return self._json({"ok": True})
        if p == "/api/choose_folder":
            try:
                path = choose_folder(body.get("initial"))
            except Exception as exc:  # z. B. tkinter nicht verfügbar
                return self._json({"error": f"Ordnerdialog nicht verfügbar: {exc}"}, 500)
            return self._json({"path": path})
        if p == "/api/open":
            folder = body.get("folder") or ""
            t0 = time.time()
            CANCEL.clear()
            PROGRESS.update({"active": True, "phase": "scan", "pct": 0, "file": "", "index": 0, "count": 0})
            try:
                with STORE_LOCK:
                    res = STORE.load(folder, bool(body.get("recursive")), body.get("options") or {},
                                     body.get("exclude") or [], body.get("pattern") or "",
                                     progress=PROGRESS.update, cancel=CANCEL.is_set,
                                     workers=_workers(body.get("perf")))
            except LoadCancelled:
                PROGRESS["active"] = False
                return self._json({"cancelled": True})
            except Exception as exc:
                PROGRESS["active"] = False
                return self._json({"error": str(exc)}, 400)
            PROGRESS.update({"active": False, "pct": 100})
            res["seconds"] = round(time.time() - t0, 2)
            return self._json(res)
        if p == "/api/cancel":
            CANCEL.set()
            return self._json({"ok": True})
        if p == "/api/preview":
            try:
                folder = os.path.abspath(body.get("folder") or "")
                full = os.path.normpath(os.path.join(folder, body.get("file") or ""))
                if not full.startswith(folder) or not os.path.isfile(full):
                    raise FileNotFoundError("Datei nicht gefunden")
                return self._json(preview_file(full, body.get("options") or {}))
            except Exception as exc:
                return self._json({"error": str(exc)}, 400)
        if p == "/api/open_file":
            try:
                path = choose_open_file(body.get("kind") or "seriestrace", body.get("initialDir"))
                if not path:
                    return self._json({"path": None})
                with open(path, "r", encoding="utf-8") as fh:
                    return self._json({"path": path, "content": fh.read()})
            except Exception as exc:
                return self._json({"error": f"Öffnen fehlgeschlagen: {exc}"}, 500)
        if p == "/api/pdf_render":            # 1. Schritt: PDF erzeugen (Ladeanzeige läuft)
            try:
                fd, tmp = tempfile.mkstemp(prefix="seriestrace_", suffix=".pdf")
                os.close(fd)
                render_pdf(body.get("html") or "", tmp)
                token = os.path.basename(tmp)
                PDF_TEMP[token] = tmp
                return self._json({"token": token, "size": os.path.getsize(tmp)})
            except Exception as exc:
                return self._json({"error": str(exc)}, 500)
        if p == "/api/pdf_save":              # 2. Schritt: Speicherort wählen
            tmp = PDF_TEMP.pop(body.get("token") or "", None)
            if not tmp or not os.path.isfile(tmp):
                return self._json({"error": "PDF nicht gefunden"}, 404)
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
        if p == "/api/save":
            content = body.get("content", "")
            kind = body.get("kind") or "csv"
            try:
                path = choose_save_file(body.get("filename") or "export.csv", body.get("initialDir"), kind)
            except Exception as exc:
                return self._json({"error": f"Speicherdialog nicht verfügbar: {exc}"}, 500)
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
                return self._json({"error": f"Speichern fehlgeschlagen: {exc}"}, 500)
            return self._json({"path": path})
        return self._json({"error": "Unbekannter Endpunkt"}, 404)


# ---------------------------------------------------------------- Browser starten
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
            if os.name != "nt":      # Port im TIME_WAIT-Zustand wiederverwenden (unter Windows nicht nötig)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    raise RuntimeError("Kein freier Port gefunden")


def _watchdog(proc: subprocess.Popen | None):
    """Beendet den Server, wenn das App-Fenster geschlossen wurde."""
    started = time.time()
    while True:
        time.sleep(2)
        now = time.time()
        if proc is not None and proc.poll() is not None:
            if now - started < 15:
                # Browser hat an einen bestehenden Prozess übergeben -> Heartbeat nutzen
                proc = None
            else:
                break
        bye = STATE["bye_at"]
        if bye and now - bye > 6:          # Fenster geschlossen (kein Neuladen)
            break
        beat = STATE["last_beat"]
        if beat and now - beat > 240:      # kein Lebenszeichen mehr
            break
    srv = STATE["server"]
    if srv:
        srv.shutdown()


def _workers(perf) -> int:
    """Einstellung „Mehrere Kerne nutzen“ -> Anzahl Hilfsprozesse (1 = aus, Standard)."""
    perf = perf if isinstance(perf, dict) else {}
    if not perf.get("parallel"):
        return 1
    return parallel.effective_workers(perf.get("cores"))


def main():
    ap = argparse.ArgumentParser(description=APP_NAME)
    ap.add_argument("--folder", help="CSV-Ordner direkt öffnen")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true", help="Kein Fenster öffnen (nur Server)")
    args = ap.parse_args()

    if args.folder:                       # nur bei ausdrücklicher Angabe direkt öffnen (einmalig)
        s = load_settings()
        s["openOnStart"] = os.path.abspath(args.folder)
        save_settings(s)

    port = _free_port(args.port)
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.daemon_threads = True
    STATE["server"] = srv
    url = f"http://127.0.0.1:{port}/"
    print(f"{APP_NAME} {VERSION} läuft unter {url}  (Beenden: Fenster schließen oder Strg+C)")

    if not args.no_browser:
        proc = open_app_window(url)
        threading.Thread(target=_watchdog, args=(proc,), daemon=True).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    import multiprocessing
    multiprocessing.freeze_support()      # nötig für Hilfsprozesse in der EXE (PyInstaller)
    main()
