"""Online Premium login for the local app, used when an account server is set.

Replaces ``local_auth.LocalWorkspaceAuth`` behind the same two calls
(``status`` and ``require_user``). The password is only ever typed on the web:
the app shows a code, the user approves it there, and the app keeps a revocable
credential plus a signed lease that works offline for a limited time.

Only Premium editing depends on this. Basic conversion, already exported files
and reading saved exams stay available when a lease runs out.
"""

from __future__ import annotations

from contextlib import contextmanager
import os
from pathlib import Path
import platform
import secrets
import sqlite3
import threading
import time
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
import httpx

from . import local_auth, premium_lease


CLOCK_TOLERANCE = 10 * 60
RETRY_SECONDS = 5 * 60  # after a failed background renewal
BLOCKED_RETRY_SECONDS = 30  # while the user is locked out and pressing buttons
TIMEOUT = httpx.Timeout(8.0, connect=4.0)
CLOUD_TIMEOUT = httpx.Timeout(60.0, connect=4.0)  # exam images over a slow line

_NOTICES = {
    "offline": "인터넷에 연결해 이용권을 갱신해 주세요. {date}까지는 연결 없이도 편집할 수 있습니다.",
    "recheck": "이용권을 확인한 지 오래되었습니다. 인터넷에 연결한 뒤 '이용권 다시 확인'을 눌러 주세요. 기본 변환은 그대로 쓸 수 있습니다.",
    "clock": "이 컴퓨터의 시계가 이전보다 앞선 때로 바뀌었습니다. 인터넷에 연결한 뒤 '이용권 다시 확인'을 눌러 주세요.",
    "inactive": "Premium 이용권이 없거나 기간이 끝났습니다. 저장한 시험지는 볼 수 있고, 기본 변환도 그대로 쓸 수 있습니다.",
}


class ServerUnavailable(Exception):
    """No trustworthy answer: offline, blocked by a proxy, or a server fault."""


def _account_server(value: str) -> str:
    url = value.strip().rstrip("/")
    parts = urlsplit(url)
    if parts.scheme == "https" and parts.netloc:
        return url
    if parts.scheme == "http" and local_auth._loopback(parts.hostname or ""):
        return url  # development server on this computer
    raise RuntimeError("HWP_MAKE_ACCOUNT_SERVER는 https 주소여야 합니다.")


def from_environment(data_dir: Path) -> "OnlineAccount | None":
    server = os.environ.get("HWP_MAKE_ACCOUNT_SERVER", "").strip()
    if not server:
        return None
    keys = [key.strip() for key in os.environ.get("HWP_MAKE_ACCOUNT_PUBLIC_KEY", "").split(",") if key.strip()]
    if not keys:
        raise RuntimeError("HWP_MAKE_ACCOUNT_SERVER를 쓰려면 HWP_MAKE_ACCOUNT_PUBLIC_KEY도 필요합니다.")
    return OnlineAccount(data_dir, _account_server(server), keys)


class OnlineAccount:
    def __init__(self, data_dir: Path, server: str, public_keys: list[str], *, http: httpx.Client | None = None):
        self.server = server
        self.public_keys = public_keys
        self.path = data_dir / "online_account.sqlite3"
        self._http = http or httpx.Client(timeout=TIMEOUT, follow_redirects=False)
        self._lock = threading.RLock()  # one conversation with the server at a time
        self._next_attempt = 0.0  # monotonic
        self._background: threading.Thread | None = None
        data_dir.mkdir(parents=True, exist_ok=True)
        with self._connection() as db:
            db.execute("CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            db.execute("INSERT OR IGNORE INTO state VALUES ('installation', ?)", (secrets.token_hex(16),))
        if os.name != "nt":
            self.path.chmod(0o600)  # holds the device credential

    # --- stored state ----------------------------------------------------

    @contextmanager
    def _connection(self):
        db = sqlite3.connect(self.path, timeout=15)
        try:
            with db:
                yield db
        finally:
            db.close()

    def _load(self) -> dict[str, str]:
        with self._connection() as db:
            return dict(db.execute("SELECT key, value FROM state"))

    def _save(self, **values: str | None) -> None:
        with self._connection() as db:
            for key, value in values.items():
                if value is None:
                    db.execute("DELETE FROM state WHERE key=?", (key,))
                else:
                    db.execute("INSERT OR REPLACE INTO state VALUES (?,?)", (key, value))

    def _forget(self) -> None:
        self._save(credential=None, lease=None, offset=None, seen=None, link=None)

    # --- server calls ----------------------------------------------------

    def _call(self, path: str, body: dict[str, Any], credential: str = "") -> tuple[int, dict[str, Any]]:
        headers = {"X-HWP-Request": "1"}
        if credential:
            headers["Authorization"] = "Bearer " + credential
        try:
            response = self._http.post(self.server + path, json=body, headers=headers)
            data = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise ServerUnavailable from exc
        if not isinstance(data, dict):
            raise ServerUnavailable
        return response.status_code, data

    def cloud(self, method: str, path: str, **options: Any) -> httpx.Response:
        """One exam-sync request as this device. Raises ServerUnavailable without an answer."""
        state = self._load()
        if "credential" not in state:
            raise ServerUnavailable
        try:
            return self._http.request(method, self.server + path, timeout=CLOUD_TIMEOUT, headers={
                "X-HWP-Request": "1", "X-HWP-Installation": state["installation"],
                "Authorization": "Bearer " + state["credential"]}, **options)
        except httpx.HTTPError as exc:
            raise ServerUnavailable from exc

    def owner(self) -> tuple[str, bool] | None:
        """(exam owner, may edit) for background work, or None while signed out."""
        current = self._evaluate()
        if not current.get("account"):
            return None
        return "account:" + current["account"], current["active"]

    def _accept(self, lease: Any, installation: str, **extra: str | None) -> None:
        try:
            payload = premium_lease.verify(lease, self.public_keys, installation)
        except premium_lease.LeaseError as exc:
            raise ServerUnavailable from exc
        # Server time minus ours, so a wrong PC clock does not lock the user out.
        self._save(lease=lease, offset=repr(payload["iat"] - time.time()), seen=repr(payload["iat"]), **extra)
        self._next_attempt = 0.0

    def renew(self) -> bool:
        """Ask for a fresh lease now. False when the server could not be reached."""
        with self._lock:
            state = self._load()
            if "credential" not in state:
                return True
            try:
                status, data = self._call(
                    "/api/device/renew", {"installation": state["installation"]}, state["credential"])
                if status == 401 and data.get("code") == "device_unlinked":
                    self._forget()
                    return True
                if status != 200:
                    raise ServerUnavailable
                self._accept(data.get("lease"), state["installation"])
                return True
            except ServerUnavailable:
                self._next_attempt = time.monotonic() + RETRY_SECONDS
                return False

    # --- lease state -----------------------------------------------------

    def _evaluate(self) -> dict[str, Any]:
        """Judge the stored lease without contacting the server."""
        state = self._load()
        if "credential" not in state or "lease" not in state:
            return {"state": "signed_out", "active": False, "due": False}
        try:
            lease = premium_lease.verify(state["lease"], self.public_keys, state["installation"])
            now = time.time() + float(state["offset"])
            seen = float(state["seen"])
        except (premium_lease.LeaseError, KeyError, ValueError):
            # Damaged or edited state: the credential can still fetch a valid lease.
            return {"state": "recheck", "active": False, "due": True, "name": "", "account": None}
        if now < seen - CLOCK_TOLERANCE:
            result = "clock"
        elif not lease["features"]:
            result = "inactive"
        elif now > lease["offline_until"]:
            premium_over = lease["premium_until"] is not None and now > lease["premium_until"]
            result = "inactive" if premium_over else "recheck"
        elif now > lease["exp"]:
            result = "offline"
        else:
            result = "active"
        if now > seen + 60:
            self._save(seen=repr(now))
        return {
            "state": result,
            "active": result in {"active", "offline"},
            "due": now > lease["iat"] + premium_lease.RENEW_SECONDS or result == "clock",
            "name": lease["name"],
            "account": lease["sub"],
            "offline_until": lease["offline_until"],
            "premium_until": lease["premium_until"],
        }

    def _current(self) -> dict[str, Any]:
        """Evaluate, renewing when due. Never waits while editing is still allowed."""
        current = self._evaluate()
        if current["state"] == "signed_out" or time.monotonic() < self._next_attempt:
            return current
        if current["active"]:
            if current["due"]:
                self._renew_in_background()
            return current
        # Locked: worth one short wait, since the user may just have paid or reconnected.
        with self._lock:
            if time.monotonic() >= self._next_attempt:
                self.renew()
                self._next_attempt = time.monotonic() + BLOCKED_RETRY_SECONDS
        return self._evaluate()

    def _renew_in_background(self) -> None:
        with self._lock:
            if self._background and self._background.is_alive():
                return
            self._background = threading.Thread(target=self.renew, name="premium-renew", daemon=True)
            self._background.start()

    # --- interface shared with LocalWorkspaceAuth ------------------------

    def _describe(self, current: dict[str, Any]) -> dict[str, Any]:
        signed_in = current["state"] != "signed_out"
        notice = _NOTICES.get(current["state"], "")
        if "{date}" in notice:
            day = time.localtime(current["offline_until"])
            notice = notice.format(date=f"{day.tm_mon}월 {day.tm_mday}일")
        return {
            "authenticated": signed_in,
            "user": {"name": current["name"] or "내 계정"} if signed_in else None,
            "setup_required": False,
            "mode": "online_account",
            "premium_access": current["active"],
            "account": {
                "state": current["state"],
                "notice": notice,
                "premium_until": current.get("premium_until"),
                "offline_until": current.get("offline_until") if current["active"] else None,
                "server": self.server,
            },
        }

    def status(self, token: str = "") -> dict[str, Any]:
        return self._describe(self._current())

    def require_user(self, request: Request | None, *, premium: bool = True) -> dict[str, str]:
        self._check_local(request)
        if request is not None and request.method not in {"GET", "HEAD", "OPTIONS"}:
            local_auth._check_same_origin(request)
        current = self._current()
        if current["state"] == "signed_out":
            raise local_auth._error(401, "login_required", "프리미엄 시험지 작업을 계속하려면 로그인해 주세요.")
        if premium and not current["active"]:
            raise local_auth._error(403, "premium_" + current["state"], _NOTICES[current["state"]])
        if current["account"] is None:
            raise local_auth._error(403, "premium_recheck", _NOTICES["recheck"])
        return {"name": current["name"], "owner": "account:" + current["account"]}

    @staticmethod
    def _check_local(request: Request | None) -> None:
        # There is no browser cookie in this mode, so only this computer may use it.
        peer = request.client.host if request is not None and request.client else ""
        if not local_auth._loopback(peer):
            raise local_auth._error(403, "local_access_required", "이 컴퓨터에서 연 화면에서만 사용할 수 있습니다.")

    # --- linking ---------------------------------------------------------

    def start_link(self) -> dict[str, Any]:
        with self._lock:
            system = {"Darwin": "Mac"}.get(platform.system(), platform.system())
            name = f"{platform.node() or 'PC'} ({system or 'PC'})"[-80:]
            try:
                status, data = self._call(
                    "/api/device/start", {"installation": self._load()["installation"], "name": name})
                if status == 429:
                    raise local_auth._error(429, "login_rate_limited", "로그인 시도가 많습니다. 15분 후 다시 시도해 주세요.")
                if status != 200:
                    raise ServerUnavailable
                secret = str(data["device_code"])
                answer = {
                    "code": str(data["user_code"]),
                    # Built from the configured server; the reply cannot send the user elsewhere.
                    "url": f"{self.server}/#device={data['user_code']}",
                    "interval": max(2, int(data["interval"])),
                    "expires_in": int(data["expires_in"]),
                }
            except (ServerUnavailable, KeyError, TypeError, ValueError) as exc:
                raise self._unavailable() from exc
            self._save(link=secret)
            return answer

    def poll_link(self) -> dict[str, Any]:
        with self._lock:
            state = self._load()
            if "link" not in state:
                return {"status": "expired"}
            try:
                status, data = self._call("/api/device/token", {"device_code": state["link"]})
                if status != 200:
                    raise ServerUnavailable
                result = data.get("status")
                if result == "approved":
                    self._accept(
                        data.get("lease"), state["installation"], credential=str(data["credential"]), link=None)
                    return {"status": "approved", "session": self._describe(self._evaluate())}
            except (ServerUnavailable, KeyError):
                return {"status": "pending", "offline": True}  # the screen keeps polling until it expires
            if result == "pending":
                return {"status": "pending"}
            self._save(link=None)
            return {"status": "denied" if result == "denied" else "expired"}

    def sign_out(self) -> None:
        with self._lock:
            credential = self._load().get("credential")
            self._forget()
            if credential:
                try:
                    self._call("/api/device/unlink", {}, credential)
                except ServerUnavailable:
                    pass  # offline: the slot can still be freed from the web account

    @staticmethod
    def _unavailable():
        return local_auth._error(
            503, "account_server_unavailable",
            "로그인 서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요. 기본 변환은 연결 없이 쓸 수 있습니다.")

    def router(self) -> APIRouter:
        router = APIRouter()

        def reply(body: dict[str, Any]) -> JSONResponse:
            return JSONResponse(body, headers={"Cache-Control": "no-store"})

        def guard(request: Request) -> None:
            self._check_local(request)
            local_auth._check_same_origin(request)

        @router.get("/api/session")
        def session_status(request: Request):
            self._check_local(request)
            return reply(self.status())

        @router.post("/api/session/link")
        def link(request: Request):
            guard(request)
            return reply(self.start_link())

        @router.post("/api/session/link/poll")
        def poll(request: Request):
            guard(request)
            return reply(self.poll_link())

        @router.post("/api/session/refresh")
        def refresh(request: Request):
            guard(request)
            if not self.renew():
                raise self._unavailable()
            return reply(self._describe(self._evaluate()))

        @router.post("/api/session/logout")
        def logout(request: Request):
            guard(request)
            self.sign_out()
            return reply(self._describe(self._evaluate()))

        return router
