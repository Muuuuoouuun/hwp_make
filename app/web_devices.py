"""Premium entitlements and linked desktop apps for the web account server.

Linking follows the device-code pattern: the app shows a short code, the user
approves it in the browser after signing in, and the app collects a credential.
The app therefore never sees the account password.
"""

from __future__ import annotations

import os
from pathlib import Path
import secrets
import sqlite3
import time

from . import premium_lease
from .web_store import Store, digest


LINK_SECONDS = 10 * 60
POLL_SECONDS = 3
MAX_DEVICES = 3
# No vowels or look-alikes: codes are read off one screen and compared on another.
CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ"


class LinkNotFound(LookupError):
    pass


class DeviceLimit(Exception):
    pass


def normal_code(value: str) -> str:
    return "".join(char for char in value.upper() if char.isalnum())


def shown_code(value: str) -> str:
    return f"{value[:4]}-{value[4:]}"


class Devices:
    def __init__(self, store: Store):
        self.store = store
        with store.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS entitlements (
                    owner_id TEXT PRIMARY KEY REFERENCES users(id),
                    until REAL NOT NULL, note TEXT NOT NULL DEFAULT '', updated REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS devices (
                    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id),
                    installation TEXT NOT NULL, name TEXT NOT NULL,
                    credential TEXT UNIQUE NOT NULL, created REAL NOT NULL, seen REAL NOT NULL,
                    UNIQUE(owner_id, installation));
                CREATE TABLE IF NOT EXISTS device_links (
                    secret TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL,
                    installation TEXT NOT NULL, name TEXT NOT NULL,
                    state TEXT NOT NULL DEFAULT 'pending', owner_id TEXT REFERENCES users(id),
                    created REAL NOT NULL, expires REAL NOT NULL);
            """)

    # --- signing key -----------------------------------------------------

    def private_key(self) -> str:
        """The deployment secret, or a key file created once beside the database."""
        configured = os.environ.get("HWP_WEB_SIGNING_KEY", "").strip()
        if configured:
            return configured
        path = self.store.root / "premium_signing_key"
        try:
            # O_EXCL: two processes starting together must agree on one key.
            handle = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            return self._read_key(path)
        with os.fdopen(handle, "w", encoding="ascii") as stream:
            stream.write(premium_lease.new_private_key())
        return self._read_key(path)

    @staticmethod
    def _read_key(path: Path) -> str:
        for _ in range(20):
            if value := path.read_text(encoding="ascii").strip():
                return value
            time.sleep(0.05)  # another process has created the file but not written it
        raise RuntimeError("프리미엄 서명 키 파일이 비어 있습니다: " + str(path))

    # --- entitlement -----------------------------------------------------

    def premium_until(self, owner: str) -> float | None:
        with self.store.connect() as db:
            row = db.execute("SELECT until FROM entitlements WHERE owner_id=?", (owner,)).fetchone()
        return row["until"] if row else None

    def premium(self, owner: str) -> dict:
        until = self.premium_until(owner)
        return {"active": bool(until and until > time.time()), "until": until}

    def grant(self, email: str, days: int, note: str = "") -> float:
        """Operator action until billing exists. Extends any time that is left."""
        if not 1 <= days <= 3660:
            raise ValueError("기간은 1~3660일로 입력해 주세요.")
        now = time.time()
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            owner = self._owner(db, email)
            row = db.execute("SELECT until FROM entitlements WHERE owner_id=?", (owner,)).fetchone()
            until = max(now, row["until"] if row else 0) + days * 86400
            db.execute("INSERT OR REPLACE INTO entitlements VALUES (?,?,?,?)", (owner, until, note[:200], now))
        return until

    def end(self, email: str, note: str = "") -> None:
        now = time.time()
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            owner = self._owner(db, email)
            db.execute(
                "UPDATE entitlements SET until=min(until,?),note=?,updated=? WHERE owner_id=?",
                (now, note[:200], now, owner),
            )

    @staticmethod
    def _owner(db: sqlite3.Connection, email: str) -> str:
        row = db.execute("SELECT id FROM users WHERE email=?", (email.strip().lower(),)).fetchone()
        if not row:
            raise ValueError("해당 이메일의 계정이 없습니다.")
        return row["id"]

    # --- linking ---------------------------------------------------------

    def start(self, installation: str, name: str) -> dict:
        secret = secrets.token_urlsafe(32)
        now = time.time()
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM device_links WHERE expires<?", (now,))
            while True:
                code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
                if not db.execute("SELECT 1 FROM device_links WHERE code=?", (code,)).fetchone():
                    break
            db.execute(
                "INSERT INTO device_links (secret,code,installation,name,created,expires) VALUES (?,?,?,?,?,?)",
                (digest(secret), code, installation, name, now, now + LINK_SECONDS),
            )
        return {"device_code": secret, "user_code": shown_code(code),
                "expires_in": LINK_SECONDS, "interval": POLL_SECONDS}

    @staticmethod
    def _pending(db: sqlite3.Connection, code: str) -> sqlite3.Row:
        row = db.execute(
            "SELECT * FROM device_links WHERE code=? AND state='pending' AND expires>?",
            (normal_code(code), time.time()),
        ).fetchone()
        if not row:
            raise LinkNotFound(code)
        return row

    def pending(self, code: str) -> dict:
        with self.store.connect() as db:
            row = self._pending(db, code)
        return {"code": shown_code(row["code"]), "name": row["name"], "created": row["created"]}

    def decide(self, owner: str, code: str, approve: bool) -> None:
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._pending(db, code)
            if approve:
                # Approved links that the app has not collected yet hold a slot too.
                taken = {
                    item[0] for item in db.execute(
                        """SELECT installation FROM devices WHERE owner_id=:owner
                        UNION SELECT installation FROM device_links
                        WHERE owner_id=:owner AND state='approved' AND expires>:now""",
                        {"owner": owner, "now": time.time()},
                    )
                }
                if len(taken - {row["installation"]}) >= MAX_DEVICES:
                    raise DeviceLimit
            db.execute(
                "UPDATE device_links SET state=?,owner_id=? WHERE secret=?",
                ("approved" if approve else "denied", owner, row["secret"]),
            )

    def collect(self, secret: str) -> dict:
        """One poll from the app. An approved link is handed over exactly once."""
        now = time.time()
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM device_links WHERE secret=?", (digest(secret),)).fetchone()
            if not row or row["expires"] <= now:
                return {"status": "expired"}
            if row["state"] == "pending":
                return {"status": "pending"}
            db.execute("DELETE FROM device_links WHERE secret=?", (row["secret"],))
            if row["state"] != "approved":
                return {"status": "denied"}
            credential = secrets.token_urlsafe(32)
            db.execute(
                """INSERT INTO devices VALUES (?,?,?,?,?,?,?)
                ON CONFLICT(owner_id,installation) DO UPDATE SET
                name=excluded.name,credential=excluded.credential,seen=excluded.seen""",
                (secrets.token_hex(16), row["owner_id"], row["installation"], row["name"], digest(credential), now, now),
            )
        renewed = self.renew(credential, row["installation"])
        if renewed is None:  # removed on the web between the two steps
            return {"status": "expired"}
        return {"status": "approved", "credential": credential, **renewed}

    # --- linked devices --------------------------------------------------

    def renew(self, credential: str, installation: str) -> dict | None:
        now = time.time()
        with self.store.connect() as db:
            row = db.execute(
                """SELECT d.id,d.owner_id,u.name FROM devices d JOIN users u ON u.id=d.owner_id
                WHERE d.credential=? AND d.installation=?""",
                (digest(credential), installation),
            ).fetchone()
            if not row:
                return None
            db.execute("UPDATE devices SET seen=? WHERE id=?", (now, row["id"]))
        return {"lease": premium_lease.issue(
            self.private_key(), account=row["owner_id"], name=row["name"], installation=installation,
            premium_until=self.premium_until(row["owner_id"]), now=now,
        )}

    def owner(self, credential: str, installation: str) -> str | None:
        with self.store.connect() as db:
            row = db.execute("SELECT owner_id FROM devices WHERE credential=? AND installation=?",
                             (digest(credential), installation)).fetchone()
        return row["owner_id"] if row else None

    def unlink(self, credential: str) -> None:
        with self.store.connect() as db:
            db.execute("DELETE FROM devices WHERE credential=?", (digest(credential),))

    def list(self, owner: str) -> dict:
        with self.store.connect() as db:
            rows = db.execute(
                "SELECT id,name,created,seen FROM devices WHERE owner_id=? ORDER BY seen DESC", (owner,)
            ).fetchall()
        return {"items": [dict(row) for row in rows], "limit": MAX_DEVICES}

    def remove(self, owner: str, device: str) -> bool:
        with self.store.connect() as db:
            return bool(db.execute("DELETE FROM devices WHERE id=? AND owner_id=?", (device, owner)).rowcount)
