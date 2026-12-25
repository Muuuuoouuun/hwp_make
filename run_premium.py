"""HWP Make Premium: runs the local editor and shows it in the default browser.

A small window stays open while the editor runs; closing it stops the server after
sending unsent exam changes. The account server and its public key are fixed at
build time (packaging/premium.spec) and can be given by environment in development.
"""
from __future__ import annotations

from http.cookies import CookieError, SimpleCookie
import json
import os
from pathlib import Path
import secrets
import socket
import sys
import threading
import time
from urllib.parse import parse_qs
import urllib.request
import webbrowser

VERSION = "1.0.0"
NAME = "HWP Make Premium"
FROZEN = bool(getattr(sys, "frozen", False))
BUNDLE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
# The browser keeps drafts per address, so the same port is used whenever it is free.
PORTS = range(8791, 8800)
COOKIE = "hwp_make_window"


def default_data_dir() -> Path:
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / NAME
    return Path(os.environ.get("LOCALAPPDATA", Path.home())) / NAME


def configure(data_dir: Path) -> None:
    """Environment for app.main, set before it is imported."""
    os.environ["HWP_MAKE_DATA_DIR"] = str(data_dir)
    config = BUNDLE / "premium_config.json"
    if FROZEN:
        values = json.loads(config.read_text(encoding="utf-8"))
        os.environ["HWP_MAKE_ACCOUNT_SERVER"] = values["server"]
        os.environ["HWP_MAKE_ACCOUNT_PUBLIC_KEY"] = ",".join(values["public_keys"])


class Gate:
    """Only pages opened from this window reach the app.

    127.0.0.1 is shared by every program and every signed-in user of the computer, and
    the online account has no password prompt of its own. The window opens the browser
    with a one-use ticket that is exchanged for a cookie.
    """

    def __init__(self, app, key: str):
        self.app, self.key = app, key
        self._tickets: dict[str, float] = {}
        self._lock = threading.Lock()

    def ticket(self) -> str:
        value = secrets.token_urlsafe(24)
        with self._lock:
            now = time.monotonic()
            self._tickets = {key: until for key, until in self._tickets.items() if until > now}
            self._tickets[value] = now + 60
        return value

    def _redeem(self, value: str) -> bool:
        with self._lock:
            return self._tickets.pop(value, 0) > time.monotonic()

    def _same(self, value: str) -> bool:
        return secrets.compare_digest(value.encode("utf-8", "replace"), self.key.encode())

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {key.lower(): value.decode("latin-1") for key, value in scope["headers"]}
        path = scope["path"]
        if path == "/__window/ticket":  # a second start of the app, which can read the key file
            if self._same(headers.get(b"x-window-key", "")):
                return await self._reply(send, 200, self.ticket().encode(), "text/plain")
        elif path == "/__window/open":
            given = parse_qs(scope.get("query_string", b"").decode("latin-1")).get("ticket", [""])[0]
            if self._redeem(given):
                cookie = f"{COOKIE}={self.key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000"
                return await self._reply(send, 303, b"", "text/plain",
                                         [(b"location", b"/"), (b"set-cookie", cookie.encode())])
        else:
            try:
                cookie = SimpleCookie(headers.get(b"cookie", "")).get(COOKIE)
            except CookieError:
                cookie = None
            if cookie and self._same(cookie.value):
                return await self.app(scope, receive, send)
        message = f"{NAME} 창에서 '편집 화면 열기'를 눌러 주세요."
        if path.startswith("/api/"):
            body = json.dumps({"detail": {"code": "window_required", "message": message}}, ensure_ascii=False)
            return await self._reply(send, 403, body.encode(), "application/json")
        page = f"<!doctype html><html lang=ko><meta charset=utf-8><title>{NAME}</title><p style='font:16px sans-serif;margin:48px'>{message}"
        await self._reply(send, 403, page.encode(), "text/html; charset=utf-8")

    @staticmethod
    async def _reply(send, status, body, kind, extra=()):
        await send({"type": "http.response.start", "status": status, "headers": [
            (b"content-type", kind.encode()), (b"content-length", str(len(body)).encode()),
            (b"cache-control", b"no-store"), (b"referrer-policy", b"no-referrer"), *extra]})
        await send({"type": "http.response.body", "body": body})


def bind(preferred: int | None = None) -> socket.socket:
    for port in ([preferred] if preferred in PORTS else []) + [port for port in PORTS if port != preferred] + [0]:
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if sys.platform == "win32":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", port))
            return listener
        except OSError:
            listener.close()
    raise OSError("사용할 수 있는 포트가 없습니다.")


class Profile:
    """The data folder: one running app per folder, and how a second start finds it."""

    def __init__(self, path: Path):
        self.path = path
        path.mkdir(parents=True, exist_ok=True)
        self._lock_file = None

    def lock(self) -> bool:
        handle = (self.path / "app.lock").open("a+b")
        try:
            if sys.platform == "win32":
                import msvcrt

                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            handle.close()
            return False
        self._lock_file = handle  # released by the system when the app ends, even after a crash
        return True

    def unlock(self) -> None:
        if self._lock_file:
            self._lock_file.close()
            self._lock_file = None

    def read(self) -> dict:
        try:
            value = json.loads((self.path / "window.json").read_text(encoding="utf-8"))
            return value if isinstance(value, dict) else {}
        except (OSError, ValueError):
            return {}

    def write(self, **values) -> None:
        target = self.path / "window.json"
        temporary = self.path / "window.json.tmp"
        with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as stream:
            json.dump(values, stream)
        temporary.replace(target)

    def running_url(self) -> str | None:
        """A fresh link into the copy that is already running, if it answers."""
        known = self.read()
        if not known.get("port") or not known.get("key"):
            return None
        base = f"http://127.0.0.1:{int(known['port'])}"
        request = urllib.request.Request(base + "/__window/ticket", headers={"X-Window-Key": str(known["key"])})
        try:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open(request, timeout=3) as response:
                return f"{base}/__window/open?ticket={response.read(200).decode('ascii')}"
        except (OSError, ValueError):
            return None


class Editor:
    """The local web app on its own thread."""

    def __init__(self, profile: Profile):
        self.profile = profile
        self.state = "starting"  # starting, ready, failed, stopped
        self.error = ""
        self.port = 0
        self.gate: Gate | None = None
        self.main = None
        self.server = None
        self.thread = threading.Thread(target=self._serve, name="editor", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def _serve(self) -> None:
        try:
            configure(self.profile.path)
            import uvicorn

            from app import main

            self.main = main
            known = self.profile.read()
            key = str(known.get("key") or "")
            if len(key) < 32:
                key = secrets.token_urlsafe(32)
            listener = bind(known.get("port"))
            self.port = listener.getsockname()[1]
            self.gate = Gate(main.app, key)
            self.server = uvicorn.Server(uvicorn.Config(
                self.gate, log_config=None, access_log=False, timeout_graceful_shutdown=5))
            self.profile.write(port=self.port, key=key)
            threading.Thread(target=self._watch, daemon=True).start()
            self.server.run(sockets=[listener])
            if self.state != "ready":
                raise RuntimeError("server did not start")
            self.state = "stopped"
        except BaseException as exc:  # uvicorn reports some start failures with SystemExit
            import traceback

            traceback.print_exc()
            self.error = f"{type(exc).__name__}: {exc}"
            self.state = "failed"

    def _watch(self) -> None:
        while not self.server.started and self.state == "starting":
            time.sleep(0.05)
        if self.server.started:
            self.state = "ready"
            if self.main._SYNC:
                self.main._SYNC.touch()  # anything the last session could not send

    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}/__window/open?ticket={self.gate.ticket()}"

    def stop(self, timeout: float = 12) -> bool:
        """Send waiting changes, then stop. False when some could not be sent."""
        if self.server:
            self.server.should_exit = True  # no new edits first, so nothing is missed
            self.thread.join(6)
        sync = self.main._SYNC if self.main else None
        return sync.close(timeout) if sync else True


class Window:
    def __init__(self, root, editor: Editor, *, open_browser=webbrowser.open):
        import tkinter as tk
        from tkinter import ttk

        self.root, self.editor, self.open_browser = root, editor, open_browser
        self.closing = False
        self.sent: bool | None = None
        font = "Apple SD Gothic Neo" if sys.platform == "darwin" else "맑은 고딕"
        root.title(NAME)
        root.resizable(False, False)  # sized by its contents, so any display scale fits
        scale = max(1.0, root.winfo_fpixels("1i") / 96)
        root.configure(bg="#f4f5fa")
        icon = BUNDLE / "app.ico" if FROZEN else BUNDLE / "packaging" / "app.ico"
        if sys.platform == "win32" and icon.is_file():
            root.iconbitmap(str(icon))
        root.option_add("*Font", (font, 10))
        style = ttk.Style(root)
        style.theme_use("clam")
        style.configure("TFrame", background="#f4f5fa")
        style.configure("TLabel", background="#f4f5fa", foreground="#202539")
        style.configure("Title.TLabel", font=(font, 16, "bold"))
        style.configure("TButton", padding=(14, 9))
        style.configure("Primary.TButton", background="#354ac4", foreground="white")
        style.map("Primary.TButton", background=[("active", "#2b3da6"), ("disabled", "#dce0eb")],
                  foreground=[("disabled", "#737b90")])
        body = ttk.Frame(root, padding=24)
        body.pack(fill="both", expand=True)
        ttk.Label(body, text=NAME, style="Title.TLabel").pack(anchor="w")
        self.text = tk.StringVar(value="편집 화면을 준비하는 중입니다.")
        ttk.Label(body, textvariable=self.text, wraplength=int(400 * scale), justify="left", width=52).pack(anchor="w", pady=(12, 18))
        row = ttk.Frame(body)
        row.pack(fill="x", side="bottom")
        self.open_button = ttk.Button(row, text="편집 화면 열기", style="Primary.TButton", command=self.open, state="disabled")
        self.open_button.pack(side="left")
        self.quit_button = ttk.Button(row, text="종료", command=self.close)
        self.quit_button.pack(side="right")
        root.protocol("WM_DELETE_WINDOW", self.close)
        self.poll()

    def poll(self) -> None:
        if self.editor.state == "ready":
            self.text.set("편집 화면이 브라우저에서 열렸습니다.\n작업하는 동안 이 창을 닫지 마세요. 최소화해도 됩니다.")
            self.open_button.configure(state="normal")
            self.open()
        elif self.editor.state == "failed":
            self.text.set("편집 화면을 시작하지 못했습니다. 앱을 종료한 뒤 다시 실행해 주세요.\n"
                          f"계속되면 이 파일과 함께 문의해 주세요: {self.editor.profile.path / 'app.log'}")
        else:
            self.root.after(150, self.poll)

    def open(self) -> None:
        url = self.editor.url()
        if self.open_browser(url) is False:
            self.text.set("브라우저를 열지 못했습니다. 기본 브라우저를 확인한 뒤 다시 눌러 주세요.")

    def close(self) -> None:
        if self.closing:
            return
        if self.editor.state == "ready":
            from tkinter import messagebox

            if not messagebox.askyesno("종료", "HWP Make를 종료할까요?\n열려 있는 편집 화면에서 더 이상 저장할 수 없습니다.",
                                       parent=self.root):
                return
        self.shut_down()

    def shut_down(self) -> None:
        self.closing = True
        self.text.set("저장한 내용을 정리하고 있습니다.")
        self.open_button.configure(state="disabled")
        self.quit_button.configure(state="disabled")
        done = threading.Event()

        def work():
            self.sent = self.editor.stop()
            done.set()

        threading.Thread(target=work, daemon=True).start()

        def wait():
            if not done.is_set():
                self.root.after(100, wait)
                return
            if not self.sent:
                from tkinter import messagebox

                messagebox.showinfo("동기화", "일부 변경을 서버에 올리지 못했습니다.\n시험지는 이 PC에 저장되어 있고, 다음에 앱을 켜면 다시 올립니다.",
                                    parent=self.root)
            self.root.destroy()

        wait()


def redirect_output(data_dir: Path) -> None:
    """A windowed program has no console: keep messages in a file, replaced when large."""
    path = data_dir / "app.log"
    mode = "a" if path.is_file() and path.stat().st_size < 1_000_000 else "w"
    stream = path.open(mode, encoding="utf-8", errors="replace", buffering=1)
    sys.stdout = sys.stderr = stream


def main() -> int:
    if len(sys.argv) == 3 and sys.argv[1] == "--self-test":
        from app.premium_selftest import run

        return run(Path(sys.argv[2]), sys.modules[__name__])
    profile = Profile(default_data_dir())
    if FROZEN:
        redirect_output(profile.path)
    if not profile.lock():
        # Already running: show it. It may still be starting.
        for _ in range(30):
            if url := profile.running_url():
                webbrowser.open(url)
                return 0
            time.sleep(0.5)
    import tkinter as tk

    if sys.platform == "win32":
        import ctypes

        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    root = tk.Tk()
    if not profile._lock_file:
        from tkinter import messagebox

        root.withdraw()
        messagebox.showerror(NAME, "앱이 이미 실행 중이지만 응답하지 않습니다.\n작업 관리자에서 종료하거나 PC를 다시 시작해 주세요.")
        return 1
    editor = Editor(profile)
    editor.start()
    Window(root, editor)
    root.mainloop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
