"""Keeps one account's Premium exams the same on several PCs. Off until turned on.

An exam travels whole: settings, full problem content and images. Problem ids and
image paths are local to a PC, so a package replaces image paths with content
hashes and the receiving PC maps them back.

Rules that protect the user's work:
- A version from another PC never edits a problem row here. Changed problems are
  added as new rows, so another exam or an open editor keeps what it shows.
- Changed on both PCs: both versions are kept, ours as a separate exam.
- Deleted on one PC but edited on another: the edit wins.
- Nothing is uploaded unless this PC's user turned sync on.

``run`` needs to know which exam is open in the editor and leaves that one alone.
The background worker therefore only uploads.
"""

from __future__ import annotations

from collections import Counter
from contextlib import contextmanager
import hashlib
import json
import logging
from pathlib import Path
import threading
import time
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError

from . import storage
from .online_account import OnlineAccount, ServerUnavailable
from .premium_exams import ExamDraft, ExamNotFound, ExamStore


FORMAT = 1
UPLOAD_DELAY = 4.0  # after the last edit
RETRY_DELAY = 120.0
BLOB = "$blob"
IMAGE_FOLDER = "uploads/sync"
log = logging.getLogger(__name__)

_ERRORS = {
    "offline": "서버에 연결하지 못했습니다. 시험지는 이 PC에 저장되어 있고, 연결되면 다시 동기화합니다.",
    "unlinked": "웹에서 이 기기의 연결을 해제했습니다. 다시 로그인해 주세요.",
    "reset": "웹에서 서버의 시험지를 모두 지워 동기화를 껐습니다. 이 PC의 시험지는 그대로 있습니다.",
    "premium_inactive": "이용권을 확인하지 못해 이 PC의 변경을 올리지 못했습니다. 다른 PC의 시험지는 받을 수 있습니다.",
    "storage_full": "서버 저장 공간이나 시험지 수 한도를 넘어 일부 시험지를 올리지 못했습니다.",
    "exam_too_large": "너무 큰 시험지는 동기화하지 못했습니다. 이 PC에는 저장되어 있습니다.",
    "newer_app": "다른 PC에서 더 새로운 버전으로 저장한 시험지가 있습니다. 앱을 업데이트해 주세요.",
    "server": "서버에서 일부 시험지를 처리하지 못했습니다. 잠시 후 다시 시도합니다.",
}


class _Stop(Exception):
    """Ends this run; the argument is an _ERRORS key."""


class _Refused(Exception):
    def __init__(self, code: str, body: dict[str, Any]):
        super().__init__(code)
        self.code, self.body = code, body


class _Problem(BaseModel):
    """Problem content from another PC, checked before it reaches the library."""

    source_type: str = Field(default="manual", max_length=40)
    source_name: str = Field(default="", max_length=1000)
    source_page: int | None = None
    number: str = Field(default="", max_length=1000)
    subject: str = Field(default="", max_length=1000)
    unit: str = Field(default="", max_length=1000)
    tags: str = Field(default="", max_length=10_000)
    title: str = Field(default="", max_length=10_000)
    stem: str = ""
    answer: str = ""
    explanation: str = ""
    problem_type: Literal["question", "passage"] = "question"
    choices: list[str] = Field(default_factory=list, max_length=1000)
    image_paths: list[Any] = Field(default_factory=list, max_length=1000)
    tables: list[Any] = Field(default_factory=list, max_length=1000)
    layout: dict[str, Any] = Field(default_factory=dict)


def _canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _digest(value: Any) -> str:
    return hashlib.sha256(_canonical(value).encode("utf-8", "surrogatepass")).hexdigest()


class ExamSync:
    def __init__(self, exams: ExamStore, account: OnlineAccount):
        self.exams = exams
        self.account = account
        self._run_lock = threading.Lock()
        self._wake = threading.Condition()
        self._due: float | None = None  # monotonic
        self._worker: threading.Thread | None = None
        self._closed = False
        self._error = ""
        self._hashes: dict[tuple[str, int, int], str] = {}
        with self._connection() as db:
            # Beside the exams on purpose: if this file is lost, both are, and a missing
            # exam can never be mistaken for one the user deleted.
            db.execute("""CREATE TABLE IF NOT EXISTS sync_accounts (
                owner_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, epoch TEXT NOT NULL DEFAULT '',
                synced_at REAL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS sync_exams (
                owner_id TEXT NOT NULL, exam_id TEXT NOT NULL, revision INTEGER NOT NULL,
                fingerprint TEXT NOT NULL, PRIMARY KEY (owner_id, exam_id))""")
            # Problem rows this module added, to reuse or clear superseded ones.
            db.execute("""CREATE TABLE IF NOT EXISTS sync_problems (
                problem_id INTEGER PRIMARY KEY, received TEXT NOT NULL, stored TEXT NOT NULL)""")

    @contextmanager
    def _connection(self):
        with self.exams._connection() as db:
            yield db

    # --- settings and state ----------------------------------------------

    def _settings(self, owner: str) -> dict[str, Any]:
        with self._connection() as db:
            row = db.execute("SELECT * FROM sync_accounts WHERE owner_id=?", (owner,)).fetchone()
        return dict(row) if row else {"enabled": 0, "epoch": "", "synced_at": None}

    def set_enabled(self, owner: str, enabled: bool) -> None:
        with self._connection() as db:
            db.execute("""INSERT INTO sync_accounts (owner_id,enabled) VALUES (?,?)
                ON CONFLICT(owner_id) DO UPDATE SET enabled=excluded.enabled""", (owner, int(enabled)))
        self._error = ""

    def status(self, owner: str) -> dict[str, Any]:
        settings = self._settings(owner)
        return {"available": True, "enabled": bool(settings["enabled"]), "synced_at": settings["synced_at"],
                "error": self._error, "message": _ERRORS.get(self._error, "")}

    def _base(self, owner: str) -> dict[str, tuple[int, str]]:
        with self._connection() as db:
            return {row["exam_id"]: (row["revision"], row["fingerprint"]) for row in
                    db.execute("SELECT * FROM sync_exams WHERE owner_id=?", (owner,))}

    def _remember(self, owner: str, exam_id: str, revision: int, fingerprint: str) -> None:
        with self._connection() as db:
            db.execute("INSERT OR REPLACE INTO sync_exams VALUES (?,?,?,?)", (owner, exam_id, revision, fingerprint))

    def _forget(self, owner: str, exam_id: str) -> None:
        with self._connection() as db:
            db.execute("DELETE FROM sync_exams WHERE owner_id=? AND exam_id=?", (owner, exam_id))

    # --- packages --------------------------------------------------------

    def _file_hash(self, path: Path) -> str:
        stat = path.stat()
        key = (str(path), stat.st_size, stat.st_mtime_ns)
        if key not in self._hashes:
            if len(self._hashes) > 20_000:
                self._hashes.clear()
            self._hashes[key] = hashlib.sha256(path.read_bytes()).hexdigest()
        return self._hashes[key]

    def _pack(self, value: Any, blobs: dict[str, Path]) -> Any:
        """Replace every stored image path, however deep, with its content hash."""
        if isinstance(value, dict):
            return {key: self._pack(item, blobs) for key, item in value.items()}
        if isinstance(value, list):
            return [self._pack(item, blobs) for item in value]
        if isinstance(value, str) and value.startswith("uploads/") and len(value) < 500:
            path = storage.resolve_data_image_path(value)
            if path is not None:
                sha = self._file_hash(path)
                blobs[sha] = path
                return {BLOB: sha, "type": path.suffix.lower()}
        return value

    def _problems(self, exam: dict[str, Any], blobs: dict[str, Path]) -> dict[int, dict[str, Any]]:
        found = storage.problem_contents([item["id"] for item in exam["items"]])
        return {
            problem_id: {key: self._pack(value, blobs) if key in ("image_paths", "layout") else value
                         for key, value in problem.items()}
            for problem_id, problem in found.items()
        }

    def _package(self, exam: dict[str, Any]) -> tuple[dict[str, Any], str, dict[str, Path]]:
        blobs: dict[str, Path] = {}
        problems = self._problems(exam, blobs)
        draft = ExamDraft.model_validate(exam).model_dump()
        # A problem deleted from the library cannot be shown or exported on any PC.
        draft["items"] = [{"label": item["label"], "answer": item["answer"], "problem": problems[item["id"]]}
                          for item in draft["items"] if item["id"] in problems]
        package = {"format": FORMAT, "exam": draft}
        return package, _digest(package), blobs

    # --- server ----------------------------------------------------------

    def _request(self, method: str, path: str, **options: Any) -> dict[str, Any]:
        response = self.account.cloud(method, path, **options)
        try:
            body = response.json()
        except ValueError as exc:
            raise ServerUnavailable from exc
        if response.status_code == 200 and isinstance(body, dict):
            return body
        code = body.get("code") if isinstance(body, dict) else None
        if code == "device_unlinked":
            self.account.renew()  # drops the login after asking once more
            raise _Stop("unlinked")
        if code == "sync_reset":
            raise _Stop("reset")
        if not code:
            raise ServerUnavailable
        raise _Refused(code, body)

    def _push(self, owner: str, exam_id: str, base: int, epoch: str, packed: tuple) -> None:
        package, fingerprint, blobs = packed
        body = {"epoch": epoch, "base_revision": base, "fingerprint": fingerprint,
                "blobs": sorted(blobs), "data": package}
        for _ in range(3):
            try:
                answer = self._request("PUT", f"/api/cloud/exams/{exam_id}", json=body)
                self._remember(owner, exam_id, int(answer["revision"]), fingerprint)
                return
            except _Refused as exc:
                if exc.code != "blobs_missing":
                    raise
                for sha in exc.body["missing"]:
                    self._request("PUT", f"/api/cloud/blobs/{sha}", content=blobs[sha].read_bytes())
        raise ServerUnavailable

    def _download(self, sha: str, suffix: str, copy: int) -> str:
        if suffix not in storage.IMAGE_EXTENSIONS or len(sha) != 64 or not sha.isalnum():
            raise ValueError("unsupported image reference")
        # Two equal images in one problem need two names, or one would be dropped as a repeat.
        relative = f"{IMAGE_FOLDER}/{sha}{f'-{copy}' if copy else ''}{suffix}"
        target = storage.DATA_DIR / relative
        if target.is_file() and self._file_hash(target) == sha:
            return relative
        content = self.account.cloud("GET", f"/api/cloud/blobs/{sha}").content
        if hashlib.sha256(content).hexdigest() != sha:
            raise ServerUnavailable
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_suffix(".tmp")
        temporary.write_bytes(content)
        temporary.replace(target)
        return relative

    def _unpack(self, value: Any, used: Counter) -> Any:
        if isinstance(value, dict):
            if BLOB in value:
                sha, suffix = str(value[BLOB]), str(value.get("type"))
                copy, used[sha + suffix] = used[sha + suffix], used[sha + suffix] + 1
                return self._download(sha, suffix, copy)
            return {key: self._unpack(item, used) for key, item in value.items()}
        if isinstance(value, list):
            return [self._unpack(item, used) for item in value]
        return value

    def _pull(self, owner: str, exam_id: str, local: dict[str, Any] | None, local_print: str) -> bool:
        """Put the server's version here. False when this PC changed it meanwhile."""
        answer = self._request("GET", f"/api/cloud/exams/{exam_id}")
        package = answer["data"]
        if package.get("format") != FORMAT:
            raise _Refused("newer_app", {})
        exam = package["exam"]
        contents = [_Problem.model_validate(item["problem"]).model_dump() for item in exam["items"]]

        # Unchanged problems keep their row, matched by content.
        have: dict[str, list[int]] = {}
        old: dict[int, str] = {}
        if local:
            old = {key: _digest(value) for key, value in self._problems(local, {}).items()}
            with self._connection() as db:
                received = {row["problem_id"]: row for row in db.execute("SELECT * FROM sync_problems")}
            for problem_id, current in old.items():
                have.setdefault(current, []).append(problem_id)
                known = received.get(problem_id)
                if known and known["stored"] == current and known["received"] != current:
                    have.setdefault(known["received"], []).append(problem_id)
        taken: set[int] = set()
        created: list[int] = []
        items = []
        try:
            for item, content in zip(exam["items"], contents):
                wanted = _digest(content)
                problem_id = next((key for key in have.get(wanted, []) if key not in taken), None)
                if problem_id is None:
                    used: Counter = Counter()
                    row = storage.create_problem({**content, "image_paths": self._unpack(content["image_paths"], used),
                                                  "layout": self._unpack(content["layout"], used)})
                    problem_id = row["id"]
                    created.append(problem_id)
                    stored = _digest(self._problems({"items": [{"id": problem_id}]}, {})[problem_id])
                    with self._connection() as db:
                        db.execute("INSERT OR REPLACE INTO sync_problems VALUES (?,?,?)", (problem_id, wanted, stored))
                taken.add(problem_id)
                items.append({"id": problem_id, "label": item.get("label", ""), "answer": item.get("answer")})
            draft = ExamDraft.model_validate({**exam, "items": items})
            # A problem edit does not change the exam's revision, so look once more.
            unchanged = local is None or self._package(self.exams.get(owner, exam_id))[1] == local_print
            placed = unchanged and self.exams.place(
                owner, exam_id, draft, expected_revision=local["revision"] if local else 0,
                updated_at=float(answer["updated"]))
        except BaseException:
            self._discard(created)
            raise
        if not placed:
            self._discard(created)
            return False
        # What is stored here, so a difference made by local text rules is not sent back as an edit.
        self._remember(owner, exam_id, int(answer["revision"]), self._package(self.exams.get(owner, exam_id))[1])
        self._clear_superseded(old, taken)
        return True

    def _discard(self, problem_ids: list[int]) -> None:
        for problem_id in problem_ids:
            storage.delete_problem(problem_id)
        with self._connection() as db:
            db.executemany("DELETE FROM sync_problems WHERE problem_id=?", [(key,) for key in problem_ids])

    def _clear_superseded(self, old: dict[int, str], kept: set[int]) -> None:
        """Remove older versions this module added, if untouched and used by no exam."""
        used = self.exams.used_problem_ids()
        with self._connection() as db:
            added = {row["problem_id"]: row["stored"] for row in db.execute("SELECT * FROM sync_problems")}
        self._discard([key for key, current in old.items()
                       if key not in kept and key not in used and added.get(key) == current])

    # --- one run ---------------------------------------------------------

    def run(self, *, open_exam: str | None = None, replace: tuple[str, ...] = (), upload_only: bool = False) -> dict:
        """Sync now. ``open_exam`` is left as it is here and reported when it is out of
        date. ``replace`` lists exams whose local changes the user already kept elsewhere."""
        result: dict[str, Any] = {"received": 0, "sent": 0, "removed": 0, "copies": [], "outdated": []}
        with self._run_lock:
            signed_in = self.account.owner()
            if not signed_in:
                return result
            owner, may_edit = signed_in
            if not self._settings(owner)["enabled"]:
                return result
            self._error = ""
            try:
                if upload_only:
                    if may_edit:
                        self._upload(owner, result)
                else:
                    self._both_ways(owner, may_edit, open_exam, set(replace), result)
                if not self._error:
                    with self._connection() as db:
                        db.execute("UPDATE sync_accounts SET synced_at=? WHERE owner_id=?", (time.time(), owner))
            except ServerUnavailable:
                self._error = "offline"
            except _Stop as exc:
                if str(exc) == "reset":
                    self._reset(owner)
                self._error = str(exc)
            return result

    def _reset(self, owner: str) -> None:
        with self._connection() as db:
            db.execute("UPDATE sync_accounts SET enabled=0,epoch='' WHERE owner_id=?", (owner,))
            db.execute("DELETE FROM sync_exams WHERE owner_id=?", (owner,))

    def _each(self, step, *args) -> bool:
        """One exam's failure must not hold back the others."""
        try:
            step(*args)
            return True
        except _Refused as exc:
            # Changed on another PC or removed a moment ago: the next full run sorts it out.
            if exc.code not in ("exam_conflict", "exam_missing"):
                self._error = exc.code if exc.code in _ERRORS else "server"
        except (ValidationError, ValueError, KeyError, TypeError, OSError) as exc:
            log.warning("exam sync skipped one exam: %s", type(exc).__name__)
            self._error = "server"
        except ExamNotFound:
            pass  # deleted in the app during this run
        return False

    def _upload(self, owner: str, result: dict) -> None:
        epoch = self._settings(owner)["epoch"]
        if not epoch:
            return  # the first contact is a full run
        base = self._base(owner)
        local = {item["id"] for item in self.exams.list_exams(owner)}

        def send(exam_id: str) -> None:
            packed = self._package(self.exams.get(owner, exam_id))
            revision, known = base.get(exam_id, (0, ""))
            if packed[1] != known:
                self._push(owner, exam_id, revision, epoch, packed)
                result["sent"] += 1

        for exam_id in local:
            self._each(send, exam_id)
        for exam_id in base.keys() - local:
            self._each(self._delete_remote, owner, exam_id, base[exam_id][0], epoch)

    def _delete_remote(self, owner: str, exam_id: str, revision: int, epoch: str) -> None:
        self._request("POST", f"/api/cloud/exams/{exam_id}/delete", json={"epoch": epoch, "base_revision": revision})
        self._forget(owner, exam_id)

    def _both_ways(self, owner: str, may_edit: bool, open_exam: str | None, replace: set[str], result: dict) -> None:
        listing = self._request("GET", "/api/cloud/exams")
        epoch = listing.get("epoch")
        if not epoch or not isinstance(listing.get("items"), list):
            raise ServerUnavailable
        known_epoch = self._settings(owner)["epoch"]
        if known_epoch and known_epoch != epoch:
            raise _Stop("reset")
        if not known_epoch:
            with self._connection() as db:
                db.execute("UPDATE sync_accounts SET epoch=? WHERE owner_id=?", (epoch, owner))
        remote = {item["id"]: item for item in listing["items"]}
        base = self._base(owner)
        local = {item["id"] for item in self.exams.list_exams(owner)}

        def settle(exam_id: str) -> None:
            theirs, known = remote.get(exam_id), base.get(exam_id)
            if exam_id not in local:
                if known and theirs and not theirs["deleted"] and theirs["revision"] == known[0]:
                    self._delete_remote(owner, exam_id, known[0], epoch)  # deleted here
                    return
                if known:
                    self._forget(owner, exam_id)
                if theirs and not theirs["deleted"] and self._pull(owner, exam_id, None, ""):
                    result["received"] += 1
                return
            exam = self.exams.get(owner, exam_id)
            packed = self._package(exam)
            changed_here = not known or packed[1] != known[1]
            changed_there = bool(theirs) and (not known or theirs["revision"] != known[0])
            if changed_there and theirs["fingerprint"] == packed[1]:
                self._remember(owner, exam_id, theirs["revision"], packed[1])
                return
            if theirs and theirs["deleted"] and not changed_here:
                if exam_id == open_exam:
                    result["outdated"].append(exam_id)
                    return
                self.exams.delete(owner, exam_id)
                self._forget(owner, exam_id)
                result["removed"] += 1
                return
            if changed_there and not theirs["deleted"]:
                if exam_id == open_exam:
                    result["outdated"].append(exam_id)
                    return
                copy = None
                if changed_here and exam_id not in replace:
                    draft = ExamDraft.model_validate({**exam, "title": f"{exam['title'][:280]} (이 PC의 변경)"})
                    copy = self.exams.create(owner, draft)
                placed = False
                try:
                    placed = self._pull(owner, exam_id, exam, packed[1])
                finally:
                    if copy and not placed:
                        self.exams.delete(owner, copy["id"])
                if placed:
                    result["received"] += 1
                    if copy:
                        result["copies"].append(copy["title"])
                        copies.append(copy["id"])
                return
            if changed_here or not theirs:
                if not may_edit:
                    self._error = "premium_inactive"
                    return
                self._push(owner, exam_id, theirs["revision"] if theirs else 0, epoch, packed)
                result["sent"] += 1

        copies: list[str] = []
        for exam_id in sorted(local | remote.keys() | base.keys()):
            self._each(settle, exam_id)
        for exam_id in copies:
            if may_edit:
                self._each(lambda key: self._push(owner, key, 0, epoch, self._package(self.exams.get(owner, key))), exam_id)

    # --- background upload -----------------------------------------------

    def touch(self) -> None:
        """Something was edited: upload shortly, even if the window is closed next."""
        with self._wake:
            if self._closed:
                return
            self._due = time.monotonic() + UPLOAD_DELAY
            if self._worker is None:
                self._worker = threading.Thread(target=self._work, name="exam-sync", daemon=True)
                self._worker.start()
            self._wake.notify()

    def _work(self) -> None:
        while True:
            with self._wake:
                while not self._closed and (self._due is None or self._due > time.monotonic()):
                    self._wake.wait(None if self._due is None else self._due - time.monotonic())
                if self._due is None:
                    return  # closed with nothing left to send
                self._due = None
            try:
                self.run(upload_only=True)
            except Exception:  # keep the thread; the next edit or run tries again
                log.exception("exam sync failed")
                self._error = "server"
            with self._wake:
                if self._closed:
                    if self._due is None:
                        return
                    continue  # edited during that upload: send once more before quitting
                if self._error in ("offline", "server") and self._due is None:
                    self._due = time.monotonic() + RETRY_DELAY

    def close(self, timeout: float = 10.0) -> bool:
        """Before quitting: send what is waiting. True when nothing is left unsent.

        Whatever does not make it is still saved here and goes out on the next start."""
        with self._wake:
            self._closed = True
            worker = self._worker
            self._wake.notify()
        if worker:
            worker.join(timeout)
            return not worker.is_alive() and not self._error
        return True
