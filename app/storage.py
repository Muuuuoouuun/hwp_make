from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

from . import math_text


PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("HWP_MAKE_DATA_DIR", PROJECT_ROOT / "data")).resolve()
UPLOAD_DIR = DATA_DIR / "uploads"
EXPORT_DIR = DATA_DIR / "exports"
DB_PATH = DATA_DIR / "problems.sqlite3"
IMAGE_EXTENSIONS = {".bmp", ".gif", ".jpeg", ".jpg", ".png", ".tif", ".tiff", ".webp"}
_SCOPED_UPLOAD_DIR: ContextVar[Path | None] = ContextVar("conversion_upload_dir", default=None)


def upload_directory() -> Path:
    return _SCOPED_UPLOAD_DIR.get() or UPLOAD_DIR


@contextmanager
def scoped_upload_directory(directory: Path):
    resolved = directory.resolve()
    if not resolved.is_relative_to(DATA_DIR):
        raise ValueError("Conversion assets must stay inside the data directory")
    token = _SCOPED_UPLOAD_DIR.set(resolved)
    try:
        yield
    finally:
        _SCOPED_UPLOAD_DIR.reset(token)


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    EXPORT_DIR.mkdir(parents=True, exist_ok=True)


def connect() -> sqlite3.Connection:
    ensure_dirs()
    conn = sqlite3.connect(DB_PATH, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 30000")
    return conn


def init_db() -> None:
    with connect() as conn:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = NORMAL")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS problems (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_type TEXT NOT NULL DEFAULT 'manual',
                source_name TEXT NOT NULL DEFAULT '',
                source_page INTEGER,
                number TEXT NOT NULL DEFAULT '',
                subject TEXT NOT NULL DEFAULT '',
                unit TEXT NOT NULL DEFAULT '',
                tags TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT '',
                stem TEXT NOT NULL DEFAULT '',
                choices_json TEXT NOT NULL DEFAULT '[]',
                answer TEXT NOT NULL DEFAULT '',
                explanation TEXT NOT NULL DEFAULT '',
                image_paths_json TEXT NOT NULL DEFAULT '[]',
                tables_json TEXT NOT NULL DEFAULT '[]',
                layout_json TEXT NOT NULL DEFAULT '{}',
                problem_type TEXT NOT NULL DEFAULT 'question',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        # 중복 감지용 콘텐츠 해시 (기존 DB에는 없을 수 있어 마이그레이션한다).
        columns = {row[1] for row in conn.execute("PRAGMA table_info(problems)")}
        if "tables_json" not in columns:
            conn.execute("ALTER TABLE problems ADD COLUMN tables_json TEXT NOT NULL DEFAULT '[]'")
        if "layout_json" not in columns:
            conn.execute("ALTER TABLE problems ADD COLUMN layout_json TEXT NOT NULL DEFAULT '{}'")
        if "content_hash" not in columns:
            conn.execute("ALTER TABLE problems ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''")
        # 공유 지문(shared passage) 1차 분리: 문항/지문 행 구분 타입.
        if "problem_type" not in columns:
            conn.execute(
                "ALTER TABLE problems ADD COLUMN problem_type TEXT NOT NULL DEFAULT 'question'"
            )
        # Backfill only legacy rows. Re-hashing every row (and reading every
        # referenced image) on each process start made startup grow with the
        # entire library size even though normal writes already maintain the hash.
        for row in conn.execute(
            """SELECT id, stem, choices_json, answer, image_paths_json, tables_json, content_hash
               FROM problems WHERE content_hash = '' OR content_hash IS NULL"""
        ).fetchall():
            digest = _content_hash(
                {
                    "stem": row["stem"],
                    "choices": row["choices_json"],
                    "answer": row["answer"],
                    "image_paths": row["image_paths_json"],
                    "tables": row["tables_json"],
                }
            )
            if digest and digest != row["content_hash"]:
                conn.execute("UPDATE problems SET content_hash = ? WHERE id = ?", (digest, row["id"]))
        conn.execute("CREATE INDEX IF NOT EXISTS idx_problems_source ON problems(source_type)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_problems_subject ON problems(subject)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_problems_tags ON problems(tags)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_problems_hash ON problems(content_hash)")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# 공유 지문 1차 분리에서 허용하는 행 타입. 알 수 없는 값은 기존 동작('question')으로 접는다.
PROBLEM_TYPES = ("question", "passage")


def normalize_problem_type(value: Any) -> str:
    text = str(value or "").strip().lower()
    return text if text in PROBLEM_TYPES else "question"


def _as_choice_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(item) for item in value]
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return [value]
        return [str(item) for item in parsed] if isinstance(parsed, list) else [value]
    return [str(value)]


def _safe_image_path_text(value: Any) -> str | None:
    text = str(value or "").strip().replace("\\", "/")
    if not text:
        return None
    path = Path(text)
    if path.is_absolute() or ".." in path.parts:
        return None
    if path.suffix.lower() not in IMAGE_EXTENSIONS:
        return None
    return path.as_posix()


def sanitize_image_paths(value: Any) -> list[str]:
    paths: list[str] = []
    seen: set[str] = set()
    for image_path in _as_choice_list(value):
        safe_path = _safe_image_path_text(image_path)
        if safe_path is None or safe_path in seen:
            continue
        paths.append(safe_path)
        seen.add(safe_path)
    return paths


def resolve_data_image_path(image_path: Any, *, must_exist: bool = True) -> Path | None:
    safe_path = _safe_image_path_text(image_path)
    if safe_path is None:
        return None
    full_path = (DATA_DIR / safe_path).resolve()
    try:
        full_path.relative_to(DATA_DIR)
    except ValueError:
        return None
    if must_exist and not full_path.is_file():
        return None
    return full_path


def _jsonable(value: Any) -> Any:
    if value is None:
        return []
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


def _normalize_text_value(value: Any) -> str:
    return math_text.normalize_recognized_math_text(str(value or ""))


def _normalize_tables(value: Any) -> Any:
    tables = _jsonable(value)
    if not isinstance(tables, list):
        return tables
    normalized_tables: list[Any] = []
    for table in tables:
        if not isinstance(table, list):
            normalized_tables.append(_normalize_text_value(table))
            continue
        normalized_rows: list[Any] = []
        for row in table:
            if isinstance(row, list):
                normalized_rows.append([_normalize_text_value(cell) for cell in row])
            else:
                normalized_rows.append(_normalize_text_value(row))
        normalized_tables.append(normalized_rows)
    return normalized_tables


def _normalize_problem_data(data: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(data)
    for key in ("number", "subject", "unit", "tags", "title", "stem", "answer", "explanation"):
        if key in normalized:
            normalized[key] = _normalize_text_value(normalized[key])
    if "choices" in normalized:
        normalized["choices"] = [_normalize_text_value(choice) for choice in _as_choice_list(normalized.get("choices"))]
    if "image_paths" in normalized:
        normalized["image_paths"] = sanitize_image_paths(normalized.get("image_paths"))
    if "tables" in normalized:
        normalized["tables"] = _normalize_tables(normalized.get("tables"))
    return normalized


def _image_fingerprints(value: Any) -> list[str]:
    fingerprints: list[str] = []
    for image_path in sanitize_image_paths(value):
        if not image_path:
            continue
        full_path = resolve_data_image_path(image_path, must_exist=True)
        if full_path is None or not full_path.is_file():
            fingerprints.append(image_path)
            continue
        fingerprints.append(hashlib.sha1(full_path.read_bytes()).hexdigest())
    return fingerprints


def _content_hash(data: dict[str, Any], *, legacy_casefold: bool = False) -> str:
    """Case-sensitive content identity; unprefixed v1 hashes remain readable."""
    normalized_data = _normalize_problem_data(data)
    parts = [str(normalized_data.get("stem") or "")]
    parts.extend(_as_choice_list(normalized_data.get("choices")))
    parts.append(str(normalized_data.get("answer") or ""))
    tables = _jsonable(normalized_data.get("tables"))
    if tables:
        parts.append(json.dumps(tables, ensure_ascii=False, sort_keys=True))
    parts.extend(_image_fingerprints(data.get("image_paths")))
    normalized = re.sub(r"\s+", " ", "\n".join(parts)).strip()
    if not normalized:
        return ""
    if legacy_casefold:
        return hashlib.sha1(normalized.lower().encode("utf-8")).hexdigest()
    return "v2:" + hashlib.sha1(normalized.encode("utf-8")).hexdigest()


def _matching_duplicate_row(
    conn: sqlite3.Connection, data: dict[str, Any], digest: str
) -> sqlite3.Row | None:
    # Avoid a destructive/eager database migration. Legacy hashes only shortlist
    # candidates; compare their actual case-sensitive content before reusing one.
    legacy_digest = _content_hash(data, legacy_casefold=True)
    rows = conn.execute(
        "SELECT * FROM problems WHERE source_name = ? AND content_hash IN (?, ?) ORDER BY id",
        (data.get("source_name") or "", digest, legacy_digest),
    ).fetchall()
    for row in rows:
        if row["content_hash"] == digest:
            return row
        stored = dict(row)
        for field in ("choices", "image_paths", "tables"):
            stored[field] = json.loads(stored[field + "_json"] or "[]")
        if _content_hash(stored) == digest:
            return row
    return None


def hash_exists(content_hash: str) -> bool:
    if not content_hash:
        return False
    with connect() as conn:
        row = conn.execute(
            "SELECT 1 FROM problems WHERE content_hash = ? LIMIT 1", (content_hash,)
        ).fetchone()
    return row is not None


def _json_list(value: Any) -> str:
    if value is None:
        return "[]"
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            return json.dumps(parsed if isinstance(parsed, list) else [value], ensure_ascii=False)
        except json.JSONDecodeError:
            return json.dumps([value], ensure_ascii=False)
    if isinstance(value, list):
        return json.dumps(value, ensure_ascii=False)
    return json.dumps([value], ensure_ascii=False)


def _json_object(value: Any) -> str:
    if value is None:
        return "{}"
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return "{}"
        return json.dumps(parsed if isinstance(parsed, dict) else {}, ensure_ascii=False)
    if isinstance(value, dict):
        return json.dumps(value, ensure_ascii=False)
    return "{}"


def row_to_problem(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    item.pop("content_hash", None)
    item["choices"] = json.loads(item.pop("choices_json") or "[]")
    item["image_paths"] = sanitize_image_paths(json.loads(item.pop("image_paths_json") or "[]"))
    item["tables"] = json.loads(item.pop("tables_json") or "[]")
    raw_layout = item.pop("layout_json", "{}") or "{}"
    try:
        layout = json.loads(raw_layout)
    except json.JSONDecodeError:
        layout = {}
    item["layout"] = layout if isinstance(layout, dict) and layout else None
    item["image_urls"] = [f"/files/{quote(path, safe='/')}" for path in item["image_paths"]]
    math_spans = math_text.analyze_problem_math(item)
    item["math_spans"] = math_spans
    item["math_summary"] = math_text.summarize_math_spans(math_spans)
    return item


def create_problem(data: dict[str, Any]) -> dict[str, Any]:
    data = _normalize_problem_data(data)
    stamp = now_iso()
    values = {
        "source_type": data.get("source_type") or "manual",
        "source_name": data.get("source_name") or "",
        "source_page": data.get("source_page"),
        "number": data.get("number") or "",
        "subject": data.get("subject") or "",
        "unit": data.get("unit") or "",
        "tags": data.get("tags") or "",
        "title": data.get("title") or "",
        "stem": data.get("stem") or "",
        "choices_json": _json_list(data.get("choices")),
        "answer": data.get("answer") or "",
        "explanation": data.get("explanation") or "",
        "image_paths_json": _json_list(data.get("image_paths")),
        "tables_json": _json_list(data.get("tables")),
        "layout_json": _json_object(data.get("layout")),
        "problem_type": normalize_problem_type(data.get("problem_type")),
        "content_hash": _content_hash(data),
        "created_at": stamp,
        "updated_at": stamp,
    }
    with connect() as conn:
        cursor = conn.execute(
            """
            INSERT INTO problems (
                source_type, source_name, source_page, number, subject, unit, tags,
                title, stem, choices_json, answer, explanation, image_paths_json,
                tables_json, layout_json, problem_type, content_hash, created_at, updated_at
            )
            VALUES (
                :source_type, :source_name, :source_page, :number, :subject, :unit, :tags,
                :title, :stem, :choices_json, :answer, :explanation, :image_paths_json,
                :tables_json, :layout_json, :problem_type, :content_hash, :created_at, :updated_at
            )
            """,
            values,
        )
        conn.commit()
        return get_problem(int(cursor.lastrowid))


def create_problem_unique(
    data: dict[str, Any], seen: set[str] | None = None
) -> dict[str, Any] | None:
    """중복이면 만들지 않고 None을 돌려준다.

    seen에는 이번 가져오기 안에서 이미 만든 해시를 모아 한 파일 내 중복도 막는다.
    DB 중복 검사는 콘텐츠 해시 + 같은 출처(source_name)일 때만 적용한다:
    같은 출처 재가져오기는 멱등하게 건너뛰고, 다른 출처의 동일 문구는 새 문항으로 허용한다
    (수동 입력 등 source_name이 빈 문자열인 경우는 빈 문자열끼리 일치해 기존 차단 유지).
    식별 텍스트가 없는(빈 해시) 문항은 항상 새로 만든다(이미지 전용 등)."""
    data = _normalize_problem_data(data)
    digest = _content_hash(data)
    if digest:
        if seen is not None and digest in seen:
            return None
    stamp = now_iso()
    values = {
        "source_type": data.get("source_type") or "manual",
        "source_name": data.get("source_name") or "",
        "source_page": data.get("source_page"),
        "number": data.get("number") or "",
        "subject": data.get("subject") or "",
        "unit": data.get("unit") or "",
        "tags": data.get("tags") or "",
        "title": data.get("title") or "",
        "stem": data.get("stem") or "",
        "choices_json": _json_list(data.get("choices")),
        "answer": data.get("answer") or "",
        "explanation": data.get("explanation") or "",
        "image_paths_json": _json_list(data.get("image_paths")),
        "tables_json": _json_list(data.get("tables")),
        "layout_json": _json_object(data.get("layout")),
        "problem_type": normalize_problem_type(data.get("problem_type")),
        "content_hash": digest,
        "created_at": stamp,
        "updated_at": stamp,
    }
    # A separate ``hash_exists`` followed by ``create_problem`` races under
    # concurrent imports. BEGIN IMMEDIATE serializes the check+insert pair
    # across threads and processes without deleting any existing user rows.
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if digest:
            row = _matching_duplicate_row(conn, data, digest)
            if row is not None:
                conn.rollback()
                return None
        cursor = conn.execute(
            """
            INSERT INTO problems (
                source_type, source_name, source_page, number, subject, unit, tags,
                title, stem, choices_json, answer, explanation, image_paths_json,
                tables_json, layout_json, problem_type, content_hash, created_at, updated_at
            )
            VALUES (
                :source_type, :source_name, :source_page, :number, :subject, :unit, :tags,
                :title, :stem, :choices_json, :answer, :explanation, :image_paths_json,
                :tables_json, :layout_json, :problem_type, :content_hash, :created_at, :updated_at
            )
            """,
            values,
        )
        problem_id = int(cursor.lastrowid)
        conn.commit()
    if digest and seen is not None:
        seen.add(digest)
    return get_problem(problem_id)


def find_existing_problem(data: dict[str, Any]) -> dict[str, Any] | None:
    """create_problem_unique가 중복으로 건너뛴 데이터의 기존 문항을 돌려준다.

    같은 출처(content_hash + source_name) 재가져오기에서 건너뛴 문항을 다시
    내보내기 대상으로 재사용할 수 있게 한다. 식별 텍스트가 없으면 None."""
    data = _normalize_problem_data(data)
    digest = _content_hash(data)
    if not digest:
        return None
    with connect() as conn:
        row = _matching_duplicate_row(conn, data, digest)
    return row_to_problem(row) if row else None


def get_problem(problem_id: int) -> dict[str, Any]:
    with connect() as conn:
        row = conn.execute("SELECT * FROM problems WHERE id = ?", (problem_id,)).fetchone()
    if row is None:
        raise KeyError(problem_id)
    return row_to_problem(row)


def problem_contents(ids: list[int]) -> dict[int, dict[str, Any]]:
    """Stored content by id, without the display-only math analysis."""
    found: dict[int, dict[str, Any]] = {}
    with connect() as conn:
        for start in range(0, len(ids), 500):
            batch = ids[start:start + 500]
            marks = ",".join("?" for _ in batch)
            for row in conn.execute(f"SELECT * FROM problems WHERE id IN ({marks})", batch):
                item = {key: row[key] for key in (
                    "source_type", "source_name", "source_page", "number", "subject", "unit", "tags",
                    "title", "stem", "answer", "explanation", "problem_type")}
                item["choices"] = json.loads(row["choices_json"] or "[]")
                item["image_paths"] = json.loads(row["image_paths_json"] or "[]")
                item["tables"] = json.loads(row["tables_json"] or "[]")
                item["layout"] = json.loads(row["layout_json"] or "{}")
                found[row["id"]] = item
    return found


def update_problem(problem_id: int, data: dict[str, Any]) -> dict[str, Any]:
    data = _normalize_problem_data(data)
    allowed = {
        "source_type",
        "source_name",
        "source_page",
        "number",
        "subject",
        "unit",
        "tags",
        "title",
        "stem",
        "answer",
        "explanation",
    }
    assignments: list[str] = []
    values: dict[str, Any] = {"id": problem_id, "updated_at": now_iso()}
    for key in allowed:
        if key in data:
            assignments.append(f"{key} = :{key}")
            # A missing page stays nullable so subsequent editor saves can send
            # the stored value back through the integer API field.
            values[key] = data[key] if data[key] is not None or key == "source_page" else ""
    if "choices" in data:
        assignments.append("choices_json = :choices_json")
        values["choices_json"] = _json_list(data.get("choices"))
    if "image_paths" in data:
        assignments.append("image_paths_json = :image_paths_json")
        values["image_paths_json"] = _json_list(data.get("image_paths"))
    if "tables" in data:
        assignments.append("tables_json = :tables_json")
        values["tables_json"] = _json_list(data.get("tables"))
    if "layout" in data:
        assignments.append("layout_json = :layout_json")
        values["layout_json"] = _json_object(data.get("layout"))
    if "problem_type" in data:
        assignments.append("problem_type = :problem_type")
        values["problem_type"] = normalize_problem_type(data.get("problem_type"))
    if any(key in data for key in ("stem", "choices", "answer", "image_paths", "tables")):
        current = get_problem(problem_id)
        assignments.append("content_hash = :content_hash")
        values["content_hash"] = _content_hash(
            {
                "stem": data.get("stem", current["stem"]),
                "choices": data["choices"] if "choices" in data else current["choices"],
                "answer": data.get("answer", current["answer"]),
                "image_paths": data["image_paths"] if "image_paths" in data else current["image_paths"],
                "tables": data["tables"] if "tables" in data else current["tables"],
            }
        )
    if not assignments:
        return get_problem(problem_id)
    assignments.append("updated_at = :updated_at")
    with connect() as conn:
        conn.execute(f"UPDATE problems SET {', '.join(assignments)} WHERE id = :id", values)
        conn.commit()
    return get_problem(problem_id)


def delete_problem(problem_id: int) -> None:
    with connect() as conn:
        conn.execute("DELETE FROM problems WHERE id = ?", (problem_id,))
        conn.commit()


def _problem_filter_clause(
    query: str = "",
    source_type: str = "",
    subject: str = "",
    tag: str = "",
) -> tuple[str, list[Any]]:
    where: list[str] = []
    params: list[Any] = []
    if query:
        like = f"%{query}%"
        where.append(
            "(title LIKE ? OR stem LIKE ? OR source_name LIKE ? OR number LIKE ? OR answer LIKE ?)"
        )
        params.extend([like, like, like, like, like])
    if source_type:
        where.append("source_type = ?")
        params.append(source_type)
    if subject:
        where.append("subject LIKE ?")
        params.append(f"%{subject}%")
    if tag:
        where.append("tags LIKE ?")
        params.append(f"%{tag}%")
    clause = f"WHERE {' AND '.join(where)}" if where else ""
    return clause, params


def count_problems(
    query: str = "",
    source_type: str = "",
    subject: str = "",
    tag: str = "",
) -> int:
    clause, params = _problem_filter_clause(query, source_type, subject, tag)
    with connect() as conn:
        row = conn.execute(f"SELECT COUNT(*) AS total FROM problems {clause}", params).fetchone()
    return int(row["total"] if row else 0)


def list_problems(
    query: str = "",
    source_type: str = "",
    subject: str = "",
    tag: str = "",
    limit: int = 300,
    offset: int = 0,
) -> list[dict[str, Any]]:
    clause, params = _problem_filter_clause(query, source_type, subject, tag)
    with connect() as conn:
        rows = conn.execute(
            f"SELECT * FROM problems {clause} ORDER BY id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
    return [row_to_problem(row) for row in rows]


def get_problems_by_ids(ids: list[int]) -> list[dict[str, Any]]:
    if not ids:
        return []
    placeholders = ",".join("?" for _ in ids)
    order = {problem_id: index for index, problem_id in enumerate(ids)}
    with connect() as conn:
        rows = conn.execute(
            f"SELECT * FROM problems WHERE id IN ({placeholders})",
            ids,
        ).fetchall()
    problems = [row_to_problem(row) for row in rows]
    problems.sort(key=lambda item: order.get(item["id"], 0))
    return problems


# --- 내보내기 기록 -----------------------------------------------------------


def _conversion_metadata(path: Path, export_root: Path) -> dict[str, Any] | None:
    report_path = path.parent / "layout_report.json"
    if path.suffix.lower() not in {".hwpx", ".hwp"} or not report_path.is_file():
        return None
    try:
        report = json.loads(report_path.read_text(encoding="utf-8"))
        # The delivered file (HWP when requested) and its checked HWPX share the run.
        delivered = {(report.get(key) or {}).get("name") for key in ("export", "hwpx_export")}
        if path.relative_to(export_root).as_posix() not in delivered:
            return None
        report_name = report_path.relative_to(export_root).as_posix()
        source_ref = (report.get("source") or {}).get("copy") or {}
        source_name = str(source_ref.get("name") or "")
        source_path = (export_root / source_name).resolve()
        if not source_name:
            candidates = list(path.parent.glob("*.pdf"))
            source_path = candidates[0].resolve() if len(candidates) == 1 else None
        source = None
        if source_path and source_path.is_file() and source_path.is_relative_to(export_root):
            source_name = source_path.relative_to(export_root).as_posix()
            source = {"name": str((report.get("source") or {}).get("name") or source_path.name),
                      "url": f"/files/exports/{quote(source_name, safe='/')}"}
        return {
            "source": source,
            "report": {"name": report_name, "url": f"/files/exports/{quote(report_name, safe='/')}"},
            "quality": report.get("quality") or {},
            "scope": report.get("scope") or {},
            "summary": {
                "output_page_count": (report.get("fidelity") or {}).get("hwpx_page_count"),
                "output_problem_count": (report.get("stats") or {}).get("output_problem_count"),
            },
        }
    except (OSError, ValueError, TypeError, AttributeError):
        # Older/incomplete sidecars must not hide otherwise downloadable files.
        return None


def list_exports() -> list[dict[str, Any]]:
    """data/exports/에 저장된 내보내기 결과를 최신순으로 나열한다."""
    ensure_dirs()
    items: list[dict[str, Any]] = []
    export_root = EXPORT_DIR.resolve()
    visible_nested_formats = {"hwpx", "docx", "hwp", "pdf"}
    for path in EXPORT_DIR.rglob("*"):
        if not path.is_file():
            continue
        rel_path = path.resolve().relative_to(export_root).as_posix()
        file_format = path.suffix.lstrip(".").lower()
        if path.parent.resolve() != export_root and file_format not in visible_nested_formats:
            continue
        stat = path.stat()
        items.append(
            {
                "name": rel_path,
                "display_name": path.name,
                "size": stat.st_size,
                "modified": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(
                    timespec="seconds"
                ),
                "modified_ts": stat.st_mtime,
                "format": file_format,
                "url": f"/files/exports/{quote(rel_path, safe='/')}",
            }
        )
        conversion = _conversion_metadata(path, export_root)
        if conversion is not None:
            items[-1]["conversion"] = conversion
    items.sort(key=lambda item: item["modified_ts"], reverse=True)
    for item in items:
        item.pop("modified_ts")
    return items


def delete_export(name: str) -> bool:
    """내보내기 파일을 삭제한다. 경로 탈출을 막고 EXPORT_DIR 내부 파일만 허용한다."""
    if not name:
        return False
    export_root = EXPORT_DIR.resolve()
    target = (EXPORT_DIR / name).resolve()
    try:
        target.relative_to(export_root)
    except ValueError:
        return False
    if not target.is_file():
        return False
    target.unlink()
    return True
