"""Checks a built Premium app from the inside: ``HWP-Make-Premium.exe --self-test DIR``.

Starts the shipped window and server on a throwaway data folder with no browser and
no network. Writes ``premium-self-test.json`` to DIR; exit code 0 means all passed.
"""
from __future__ import annotations

import base64
import json
from pathlib import Path
import time
import traceback
import urllib.error
import urllib.request


class _KeepRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def run(directory: Path, launcher) -> int:
    directory = directory.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    checks: list[str] = []
    editor = root = None
    opened: list[str] = []
    try:
        import tkinter as tk

        profile = launcher.Profile(directory / "profile")
        assert profile.lock() and not launcher.Profile(directory / "profile").lock()
        checks.append("One running app per data folder")
        editor = launcher.Editor(profile)
        root = tk.Tk()
        root.withdraw()
        window = launcher.Window(root, editor, open_browser=lambda url: opened.append(url) or True)
        editor.start()
        until = time.monotonic() + 90
        while not opened and editor.state in ("starting", "ready") and time.monotonic() < until:
            root.update()
            time.sleep(.05)
        assert editor.state == "ready" and opened, editor.error or editor.state
        checks.append("Window starts the editor and opens the browser once ready")

        base = f"http://127.0.0.1:{editor.port}"
        browser = urllib.request.build_opener(urllib.request.ProxyHandler({}), _KeepRedirect())

        def fetch(path, body=None, method=None, cookie=""):
            data = json.dumps(body).encode() if body is not None else None
            headers = {"Content-Type": "application/json", "Origin": base, "Cookie": cookie}
            url = path if path.startswith("http") else base + path
            try:
                with browser.open(urllib.request.Request(url, data, headers, method=method), timeout=60) as answer:
                    return answer.status, answer.headers, answer.read()
            except urllib.error.HTTPError as error:
                return error.code, error.headers, error.read()

        for path in ("/", "/api/health", "/static/app.js", "/__window/ticket", "/__window/open?ticket=x"):
            assert fetch(path)[0] == 403, path
        status, headers, _ = fetch(opened[0])
        cookie = headers["Set-Cookie"].split(";")[0]
        assert status == 303 and "HttpOnly" in headers["Set-Cookie"]
        assert fetch(opened[0])[0] == 403, "a ticket works once"
        second = launcher.Profile(directory / "profile").running_url()
        assert second and fetch(second)[0] == 303
        checks.append("Only the window can open the editor; a second start joins the first")

        status, _, page = fetch("/", cookie=cookie)
        assert status == 200 and b"sessionModal" in page
        for path in ("/static/app.js", "/static/premium-exams.js", "/static/studio-views.js", "/static/styles.css"):
            assert fetch(path, cookie=cookie)[0] == 200, path
        session = json.loads(fetch("/api/session", cookie=cookie)[2])
        assert session["mode"] == "online_account" and not session["authenticated"]
        assert fetch("/api/exams", cookie=cookie)[0] == 401
        checks.append("Editor files present; Premium asks for the web account")

        text = "1. 다음 중 옳은 것은?\n① 가\n② 나\n정답: ②\n"
        status, _, body = fetch("/api/import", {
            "kind": "text", "filename": "시험.txt", "metadata": {},
            "data_base64": base64.b64encode(text.encode()).decode()}, cookie=cookie)
        assert status == 200, body
        ids = json.loads(body)["ordered_ids"]
        for kind in ("hwpx", "docx"):
            status, _, body = fetch("/api/export", {"ids": ids, "format": kind}, cookie=cookie)
            assert status == 200, body
            assert list((directory / "profile" / "exports").rglob("*." + kind)), kind
        checks.append("Basic conversion works without a login: import, HWPX, DOCX")

        from app import premium_lease

        key = premium_lease.new_private_key()
        lease = premium_lease.issue(key, account="u", name="n", installation="a" * 32,
                                    premium_until=time.time() + 9e6, now=time.time())
        assert premium_lease.verify(lease, [premium_lease.public_key(key)], "a" * 32)["features"]
        import rhwp  # noqa: F401  native renderer
        import fitz

        assert fitz.open().new_page()
        checks.append("Bundled native parts load: signatures, PDF, HWP renderer")

        window.shut_down()
        root.mainloop()
        root = None
        assert editor.state == "stopped" and window.sent
        checks.append("Closing the window stops the server")
        result = {"ok": True, "version": launcher.VERSION, "checks": checks}
    except BaseException:
        result = {"ok": False, "checks": checks, "error": traceback.format_exc()}
        if editor and editor.server:
            editor.server.should_exit = True
        if root:
            root.destroy()
    (directory / "premium-self-test.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0 if result["ok"] else 1
