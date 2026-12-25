"""Server copies of Premium exams, so one account can continue on another PC.

An exam is stored whole: its settings and full problem content as one JSON
document, plus the images it uses, addressed by SHA-256 and kept per account so
that nobody can learn whether another account holds the same file. The server
never merges. A write names the revision it was based on and is refused when
that is no longer current; the app then keeps both versions.

``epoch`` changes when the user erases the server copies on the web. An app that
still holds the old epoch must stop syncing instead of uploading everything again.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import secrets
import sqlite3
import time
import zlib

from .web_store import Store


MAX_EXAMS = 500
MAX_ACCOUNT_BYTES = 1024 * 1024 * 1024
MAX_EXAM_BYTES = 16 * 1024 * 1024  # JSON, uncompressed
MAX_BLOB_BYTES = 20 * 1024 * 1024
MAX_BLOBS_PER_EXAM = 5000
BLOB_GRACE_SECONDS = 3600  # images arrive before the exam that uses them
TOMBSTONE_SECONDS = 400 * 86400
SHA = re.compile(r"[a-f0-9]{64}")


class SyncRefused(Exception):
    """A refusal the app handles by ``code``; never shown to the user as is."""

    def __init__(self, status: int, code: str, **detail):
        super().__init__(code)
        self.status = status
        self.body = {"code": code, **detail}


class CloudExams:
    def __init__(self, store: Store):
        self.store = store
        self.root = store.root / "exam_blobs"
        self.root.mkdir(exist_ok=True)
        with store.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS cloud_accounts (
                    owner_id TEXT PRIMARY KEY REFERENCES users(id), epoch TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS cloud_exams (
                    owner_id TEXT NOT NULL REFERENCES users(id), id TEXT NOT NULL,
                    revision INTEGER NOT NULL, fingerprint TEXT NOT NULL,
                    data BLOB, size INTEGER NOT NULL, updated REAL NOT NULL,
                    PRIMARY KEY (owner_id, id));
                CREATE TABLE IF NOT EXISTS cloud_blobs (
                    owner_id TEXT NOT NULL REFERENCES users(id), sha TEXT NOT NULL,
                    size INTEGER NOT NULL, created REAL NOT NULL,
                    PRIMARY KEY (owner_id, sha));
                CREATE TABLE IF NOT EXISTS cloud_exam_blobs (
                    owner_id TEXT NOT NULL, exam_id TEXT NOT NULL, sha TEXT NOT NULL,
                    PRIMARY KEY (owner_id, exam_id, sha));
                CREATE INDEX IF NOT EXISTS cloud_blob_use ON cloud_exam_blobs(owner_id, sha);
            """)

    # --- helpers ---------------------------------------------------------

    @staticmethod
    def _epoch(db: sqlite3.Connection, owner: str) -> str:
        db.execute("INSERT OR IGNORE INTO cloud_accounts VALUES (?,?)", (owner, secrets.token_hex(8)))
        return db.execute("SELECT epoch FROM cloud_accounts WHERE owner_id=?", (owner,)).fetchone()["epoch"]

    def _begin(self, db: sqlite3.Connection, owner: str, epoch: str) -> None:
        db.execute("BEGIN IMMEDIATE")
        if self._epoch(db, owner) != epoch:
            raise SyncRefused(409, "sync_reset")

    @staticmethod
    def _used(db: sqlite3.Connection, owner: str) -> int:
        return db.execute(
            """SELECT (SELECT coalesce(sum(size),0) FROM cloud_exams WHERE owner_id=:o)
            + (SELECT coalesce(sum(size),0) FROM cloud_blobs WHERE owner_id=:o)""", {"o": owner}).fetchone()[0]

    def _blob_path(self, owner: str, sha: str) -> Path:
        # Both parts are ours or already matched against a hex pattern.
        return self.root / owner / sha[:2] / sha

    def _collect_garbage(self, db: sqlite3.Connection, owner: str) -> list[str]:
        """Forget images no exam uses. Returns them; delete the files after commit."""
        unused = [row["sha"] for row in db.execute(
            """SELECT sha FROM cloud_blobs b WHERE owner_id=? AND created<? AND NOT EXISTS
            (SELECT 1 FROM cloud_exam_blobs u WHERE u.owner_id=b.owner_id AND u.sha=b.sha)""",
            (owner, time.time() - BLOB_GRACE_SECONDS))]
        db.executemany("DELETE FROM cloud_blobs WHERE owner_id=? AND sha=?", [(owner, sha) for sha in unused])
        return unused

    def _delete_files(self, owner: str, shas: list[str]) -> None:
        for sha in shas:
            self._blob_path(owner, sha).unlink(missing_ok=True)

    # --- exams -----------------------------------------------------------

    def listing(self, owner: str) -> dict:
        with self.store.connect() as db:
            epoch = self._epoch(db, owner)
            db.execute("DELETE FROM cloud_exams WHERE owner_id=? AND data IS NULL AND updated<?",
                       (owner, time.time() - TOMBSTONE_SECONDS))
            rows = db.execute(
                "SELECT id,revision,fingerprint,updated,data IS NULL AS deleted FROM cloud_exams WHERE owner_id=?",
                (owner,)).fetchall()
        return {"epoch": epoch, "items": [{**dict(row), "deleted": bool(row["deleted"])} for row in rows]}

    def get(self, owner: str, exam_id: str) -> dict:
        with self.store.connect() as db:
            row = db.execute(
                "SELECT * FROM cloud_exams WHERE owner_id=? AND id=? AND data IS NOT NULL", (owner, exam_id)
            ).fetchone()
        if not row:
            raise SyncRefused(404, "exam_missing")
        return {"id": exam_id, "revision": row["revision"], "fingerprint": row["fingerprint"],
                "updated": row["updated"], "data": json.loads(zlib.decompress(row["data"]))}

    def put(self, owner: str, exam_id: str, *, epoch: str, base_revision: int,
            fingerprint: str, blobs: list[str], data: dict) -> dict:
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
        if len(raw) > MAX_EXAM_BYTES or len(set(blobs)) > MAX_BLOBS_PER_EXAM:
            raise SyncRefused(413, "exam_too_large")
        packed, now = zlib.compress(raw, 6), time.time()
        blobs = sorted(set(blobs))
        with self.store.connect() as db:
            self._begin(db, owner, epoch)
            row = db.execute("SELECT revision,size,data IS NULL AS deleted FROM cloud_exams WHERE owner_id=? AND id=?",
                             (owner, exam_id)).fetchone()
            if (row["revision"] if row else 0) != base_revision:
                raise SyncRefused(409, "exam_conflict")
            held = {item["sha"] for item in db.execute("SELECT sha FROM cloud_blobs WHERE owner_id=?", (owner,))}
            if missing := [sha for sha in blobs if sha not in held]:
                raise SyncRefused(409, "blobs_missing", missing=missing)
            if not row or row["deleted"]:
                count = db.execute("SELECT count(*) FROM cloud_exams WHERE owner_id=? AND data IS NOT NULL",
                                   (owner,)).fetchone()[0]
                if count >= MAX_EXAMS:
                    raise SyncRefused(413, "storage_full")
            if self._used(db, owner) - (row["size"] if row else 0) + len(packed) > MAX_ACCOUNT_BYTES:
                raise SyncRefused(413, "storage_full")
            revision = base_revision + 1
            db.execute("INSERT OR REPLACE INTO cloud_exams VALUES (?,?,?,?,?,?,?)",
                       (owner, exam_id, revision, fingerprint, packed, len(packed), now))
            db.execute("DELETE FROM cloud_exam_blobs WHERE owner_id=? AND exam_id=?", (owner, exam_id))
            db.executemany("INSERT INTO cloud_exam_blobs VALUES (?,?,?)", [(owner, exam_id, sha) for sha in blobs])
            unused = self._collect_garbage(db, owner)
        self._delete_files(owner, unused)
        return {"revision": revision, "updated": now}

    def delete(self, owner: str, exam_id: str, *, epoch: str, base_revision: int) -> dict:
        """Erase the content now; a small marker tells the other PCs to remove theirs."""
        with self.store.connect() as db:
            self._begin(db, owner, epoch)
            row = db.execute("SELECT revision,data IS NULL AS deleted FROM cloud_exams WHERE owner_id=? AND id=?",
                             (owner, exam_id)).fetchone()
            if not row or row["deleted"]:
                return {"ok": True}
            if row["revision"] != base_revision:
                raise SyncRefused(409, "exam_conflict")
            db.execute(
                """UPDATE cloud_exams SET revision=revision+1,fingerprint='',data=NULL,size=0,updated=?
                WHERE owner_id=? AND id=?""", (time.time(), owner, exam_id))
            db.execute("DELETE FROM cloud_exam_blobs WHERE owner_id=? AND exam_id=?", (owner, exam_id))
            unused = self._collect_garbage(db, owner)
        self._delete_files(owner, unused)
        return {"ok": True}

    # --- images ----------------------------------------------------------

    def put_blob(self, owner: str, sha: str, content: bytes) -> dict:
        if not SHA.fullmatch(sha) or hashlib.sha256(content).hexdigest() != sha:
            raise SyncRefused(400, "blob_damaged")
        if len(content) > MAX_BLOB_BYTES:
            raise SyncRefused(413, "exam_too_large")
        path = self._blob_path(owner, sha)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f"{sha}.{secrets.token_hex(4)}.tmp")
        try:
            with self.store.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT 1 FROM cloud_blobs WHERE owner_id=? AND sha=?", (owner, sha)).fetchone():
                    db.execute("UPDATE cloud_blobs SET created=? WHERE owner_id=? AND sha=?", (time.time(), owner, sha))
                    if path.is_file():
                        return {"ok": True}
                elif self._used(db, owner) + len(content) > MAX_ACCOUNT_BYTES:
                    raise SyncRefused(413, "storage_full")
                temporary.write_bytes(content)
                temporary.replace(path)  # the row only ever names a complete file
                db.execute("INSERT OR REPLACE INTO cloud_blobs VALUES (?,?,?,?)", (owner, sha, len(content), time.time()))
        finally:
            temporary.unlink(missing_ok=True)
        return {"ok": True}

    def blob(self, owner: str, sha: str) -> Path:
        with self.store.connect() as db:
            known = SHA.fullmatch(sha) and db.execute(
                "SELECT 1 FROM cloud_blobs WHERE owner_id=? AND sha=?", (owner, sha)).fetchone()
        path = self._blob_path(owner, sha)
        if not known or not path.is_file():
            raise SyncRefused(404, "blob_missing")
        return path

    # --- the account page ------------------------------------------------

    def usage(self, owner: str) -> dict:
        with self.store.connect() as db:
            count = db.execute("SELECT count(*) FROM cloud_exams WHERE owner_id=? AND data IS NOT NULL",
                               (owner,)).fetchone()[0]
            return {"exams": count, "bytes": self._used(db, owner), "limit": MAX_ACCOUNT_BYTES}

    def erase(self, owner: str) -> None:
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            shas = [row["sha"] for row in db.execute("SELECT sha FROM cloud_blobs WHERE owner_id=?", (owner,))]
            for table in ("cloud_exam_blobs", "cloud_blobs", "cloud_exams"):
                db.execute(f"DELETE FROM {table} WHERE owner_id=?", (owner,))
            db.execute("INSERT OR REPLACE INTO cloud_accounts VALUES (?,?)", (owner, secrets.token_hex(8)))
        self._delete_files(owner, shas)
