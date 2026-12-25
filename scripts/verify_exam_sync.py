"""Exam sync between two PCs through the real account server, all in-process.

Each PC is a real ExamStore, problem library and OnlineAccount in its own folder.
``on(pc)`` points app.storage at that PC, as each has its own process in real use.
"""

from __future__ import annotations

import base64
import gc
import hashlib
import io
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
RUNTIME = tempfile.TemporaryDirectory(prefix="hwp-exam-sync-")
BASE = Path(RUNTIME.name)
SERVER, LOCAL = "http://127.0.0.1:8788", "http://127.0.0.1"
os.environ["HWP_MAKE_DATA_DIR"] = str(BASE / "main")
os.environ["HWP_WEB_DATA_DIR"] = str(BASE / "unused")
os.environ.pop("HWP_WEB_SIGNING_KEY", None)

from fastapi.testclient import TestClient
import httpx
from PIL import Image

from app import exam_sync, online_account, premium_lease, storage, web_exams
from app.premium_exams import ExamDraft, ExamNotFound, ExamStore, ExamUpdate
from app.web_main import create_app

web = create_app(BASE / "web", worker_enabled=False, origin=SERVER)
KEY = premium_lease.public_key(web.state.devices.private_key())
PASSWORD = "isolated-test-password-2026"


class Network:
    def __init__(self):
        self.client, self.online, self.log = TestClient(web, base_url=SERVER), True, []

    def request(self, method, url, **options):
        if not self.online:
            raise httpx.ConnectError("offline")
        options.pop("timeout", None)
        self.log.append((method, url.removeprefix(SERVER)))
        return self.client.request(method, url, **options)

    def post(self, url, **options):
        return self.request("POST", url, **options)


class PC:
    def __init__(self, name, user):
        self.root = BASE / name
        self.network = Network()
        on(self)
        storage.init_db()
        self.account = online_account.OnlineAccount(self.root, SERVER, [KEY], http=self.network)
        self.exams = ExamStore(self.root / "premium_exams.sqlite3")
        self.sync = exam_sync.ExamSync(self.exams, self.account)
        started = self.account.start_link()
        web.state.devices.decide(user["id"], started["code"], True)
        assert self.account.poll_link()["status"] == "approved"
        self.owner = self.account.owner()[0]

    def enable(self):
        self.sync.set_enabled(self.owner, True)
        return self.run()

    def run(self, **options):
        on(self)
        result = self.sync.run(**options)
        self.error = self.sync._error
        return result

    def titles(self):
        return sorted(item["title"] for item in self.exams.list_exams(self.owner))

    def exam(self, exam_id):
        return self.exams.get(self.owner, exam_id)

    def update(self, exam_id, **changes):
        exam = self.exam(exam_id)
        self.exams.update(self.owner, exam_id, ExamUpdate.model_validate(
            {**exam, **changes, "expected_revision": exam["revision"]}))

    def stems(self, exam_id):
        on(self)
        ids = [item["id"] for item in self.exam(exam_id)["items"]]
        found = storage.problem_contents(ids)
        return [found[key]["stem"] for key in ids]


def on(pc):
    storage.DATA_DIR = pc.root.resolve()
    storage.UPLOAD_DIR = storage.DATA_DIR / "uploads"
    storage.EXPORT_DIR = storage.DATA_DIR / "exports"
    storage.DB_PATH = storage.DATA_DIR / "problems.sqlite3"
    storage.ensure_dirs()


def picture(color, name):
    stream = io.BytesIO()
    Image.new("RGB", (40, 30), color).save(stream, "PNG")
    path = storage.UPLOAD_DIR / name
    path.write_bytes(stream.getvalue())
    return f"uploads/{name}", hashlib.sha256(stream.getvalue()).hexdigest()


def account(name, days=30):
    user = web.state.store.create_user(f"{name}@example.test", name, PASSWORD)
    if days:
        web.state.devices.grant(user["email"], days)
    return user


def make_exam(pc, title, *stems):
    on(pc)
    items = [{"id": storage.create_problem({"stem": stem, "number": str(index), "answer": "3"})["id"], "label": f"#{index}"}
             for index, stem in enumerate(stems, 1)]
    return pc.exams.create(pc.owner, ExamDraft(title=title, items=items))["id"]


def edit_problem(pc, exam_id, index, stem):
    on(pc)
    storage.update_problem(pc.exam(exam_id)["items"][index]["id"], {"stem": stem})


user = account("teacher")
school, home = PC("school", user), PC("home", user)


def verify_first_copy():
    on(school)
    image, image_sha = picture("red", "20260101_그림.png")
    twin, _ = picture("red", "same-picture.png")
    background, background_sha = picture("blue", "background.png")
    problem = storage.create_problem({
        "number": "7", "stem": "7. 그림을 보고 x^2 의 값을 구하시오.", "choices": ["① 1", "② 2"], "answer": "②",
        "explanation": "풀이", "tables": [[["가", "나"], ["다", "라"]]], "image_paths": [image, twin],
        "source_name": "기말.pdf", "source_page": 2,
        "layout": {"column_count": 2, "source_content": [{"geometry": {"background_path": background, "w": 12.5,
                   "images": [{"row": 0, "path": image}]}}]}})
    gone = storage.create_problem({"stem": "지운 문항"})
    exam_id = school.exams.create(school.owner, ExamDraft(
        title="기말고사", start_number=21, include_answer_sheet=True,
        items=[{"id": problem["id"], "label": "#7", "answer": "①"}, {"id": gone["id"], "label": "지움"}]))["id"]
    storage.delete_problem(gone["id"])

    assert school.run()["sent"] == 0 and not [x for x in school.network.log if "cloud" in x[1]], "off means off"
    assert school.enable()["sent"] == 1 and not school.error
    assert home.run()["received"] == 0, "each PC is turned on separately"
    for index in range(3):  # other library rows, so ids differ between the PCs
        on(home)
        storage.create_problem({"stem": f"집 문항 {index}"})
    assert home.enable()["received"] == 1 and not home.error, home.error

    exam = home.exam(exam_id)
    assert (exam["title"], exam["start_number"], exam["include_answer_sheet"]) == ("기말고사", 21, True)
    assert len(exam["items"]) == 1 and exam["items"][0]["answer"] == "①" and exam["items"][0]["id"] != problem["id"]
    on(home)
    copy = storage.problem_contents([exam["items"][0]["id"]])[exam["items"][0]["id"]]
    on(school)
    source = storage.problem_contents([problem["id"]])[problem["id"]]
    for key in source.keys() - {"image_paths", "layout"}:
        assert copy[key] == source[key], key
    on(home)
    assert len(copy["image_paths"]) == 2, "equal images in one problem both survive"
    hashes = [hashlib.sha256(storage.resolve_data_image_path(path).read_bytes()).hexdigest() for path in copy["image_paths"]]
    assert hashes == [image_sha, image_sha]
    geometry = copy["layout"]["source_content"][0]["geometry"]
    assert hashlib.sha256(storage.resolve_data_image_path(geometry["background_path"]).read_bytes()).hexdigest() == background_sha
    assert storage.resolve_data_image_path(geometry["images"][0]["path"]) and geometry["w"] == 12.5
    for pc in (home, school, home):
        before = len(pc.network.log)
        result = pc.run()
        assert not (result["sent"] or result["received"]), "nothing bounces back"
        assert len(pc.network.log) == before + 1, "an idle check is one request"
    print("PASS first copy: opt-in, settings, answers, images in and under layout, no echo")
    return exam_id


def verify_edits():
    exam_id = make_exam(school, "중간고사", "하나", "둘", "셋")
    school.run(), home.run()
    ids = [item["id"] for item in home.exam(exam_id)["items"]]

    edit_problem(school, exam_id, 1, "둘 고침")
    items = school.exam(exam_id)["items"]
    school.update(exam_id, title="중간고사 2", items=[items[2], items[0], items[1]])
    school.run()
    on(home)
    before = storage.count_problems()
    assert home.run()["received"] == 1
    assert home.stems(exam_id) == ["셋", "하나", "둘 고침"] and home.exam(exam_id)["title"] == "중간고사 2"
    now = [item["id"] for item in home.exam(exam_id)["items"]]
    assert now[:2] == [ids[2], ids[0]] and now[2] not in ids, "only the changed problem gets a new row"
    on(home)
    assert storage.count_problems() == before, "the superseded copy is cleared"

    # The edit made at home reaches school, where the originally imported row stays as it was.
    original = school.exam(exam_id)["items"][0]["id"]
    edit_problem(home, exam_id, 0, "셋 집에서 고침")
    assert home.run(upload_only=True)["sent"] == 1 and school.run()["received"] == 1
    assert school.stems(exam_id)[0] == "셋 집에서 고침"
    on(school)
    assert storage.problem_contents([original])[original]["stem"] == "셋", "library rows are never overwritten"

    # A problem shared with another exam: that exam must not change.
    other = home.exams.create(home.owner, ExamDraft(title="공유", items=home.exam(exam_id)["items"][:1]))["id"]
    home.run(), school.run()
    edit_problem(school, exam_id, 0, "학교에서 고침")
    school.run(), home.run()
    assert home.stems(exam_id)[0] == "학교에서 고침" and home.stems(other) == ["셋 집에서 고침"]
    assert school.stems(other) == ["셋 집에서 고침"]
    print("PASS edits: both directions, order, minimal rows, shared problems isolated")
    return exam_id


def verify_conflicts(exam_id):
    school.run(), home.run()
    school.update(exam_id, title="학교 제목")
    edit_problem(home, exam_id, 1, "집 내용")
    assert school.run(upload_only=True)["sent"] == 1
    assert home.run(upload_only=True)["sent"] == 0 and home.exam(exam_id)["title"] != "학교 제목", "upload never overwrites"
    # Open in the editor: reported, not touched.
    held = home.exam(exam_id)
    assert home.run(open_exam=exam_id)["outdated"] == [exam_id] and home.exam(exam_id) == held
    result = home.run()
    assert len(result["copies"]) == 1 and home.exam(exam_id)["title"] == "학교 제목"
    copy = next(item["id"] for item in home.exams.list_exams(home.owner) if item["title"] == result["copies"][0])
    assert home.stems(copy)[1] == "집 내용" and home.stems(exam_id)[1] != "집 내용"
    school.run()
    assert school.stems(copy)[1] == "집 내용", "the kept copy syncs too"

    # The user already kept their version as a new exam: no second copy.
    school.update(exam_id, title="학교 둘")
    home.update(exam_id, title="집 둘")
    school.run()
    count = len(home.titles())
    assert home.run(replace=(exam_id,))["copies"] == [] and len(home.titles()) == count
    assert home.exam(exam_id)["title"] == "학교 둘"

    # The same edit on both PCs is not a conflict.
    school.update(exam_id, title="같음")
    home.update(exam_id, title="같음")
    school.run()
    assert home.run()["copies"] == [] and len(home.titles()) == count

    # An edit landing here while the download is running is not lost.
    school.update(exam_id, title="학교 셋")
    school.run()
    real = home.sync._request

    def late(method, path, **options):
        answer = real(method, path, **options)
        if method == "GET" and path.endswith(exam_id):
            home.update(exam_id, title="방금 집에서")
        return answer

    home.sync._request = late
    assert home.run()["received"] == 0 and home.exam(exam_id)["title"] == "방금 집에서"
    home.sync._request = real
    result = home.run()
    assert result["copies"] == ["방금 집에서 (이 PC의 변경)"] and home.exam(exam_id)["title"] == "학교 셋"
    print("PASS conflicts: both kept, open exam untouched, no needless copies, edit during download")


def verify_deletes():
    keep = make_exam(school, "지우기", "ㄱ")
    edited = make_exam(school, "지우고 고치기", "ㄴ")
    school.run(), home.run()
    school.exams.delete(school.owner, keep)
    school.exams.delete(school.owner, edited)
    home.update(edited, title="집에서 고침")
    assert school.run(upload_only=True) and home.run()["removed"] == 1
    assert "지우기" not in home.titles() and "집에서 고침" in home.titles(), "an edit beats a delete"
    school.run()
    assert school.exam(edited)["title"] == "집에서 고침"
    with web.state.store.connect() as db:
        row = db.execute("SELECT data,size FROM cloud_exams WHERE id=?", (keep,)).fetchone()
    assert row["data"] is None and row["size"] == 0, "deleted content leaves the server at once"

    # Deleted here while changed there: comes back instead of vanishing.
    school.exams.delete(school.owner, edited)
    home.update(edited, title="또 고침")
    home.run(), school.run()
    assert school.exam(edited)["title"] == "또 고침"
    print("PASS deletes: propagate, edit wins, server content erased")


def verify_offline_and_plan():
    exam_id = make_exam(school, "오프라인", "ㄷ")
    school.network.online = False
    school.run()
    assert school.error == "offline" and school.exam(exam_id)
    school.network.online = True
    school.run(), home.run()
    assert "오프라인" in home.titles()

    # Plan over: other PCs' work still arrives, nothing is uploaded, deleting works.
    school.update(exam_id, title="마지막 변경")
    school.run()
    web.state.devices.end(user["email"])
    assert home.account.renew()
    late = make_exam(home, "기간 끝난 뒤", "ㄹ")
    assert home.run()["received"] == 1 and home.error == "premium_inactive" and home.exam(exam_id)["title"] == "마지막 변경"
    # The server decides by itself too, whatever the app believes.
    answer = home.account.cloud("PUT", f"/api/cloud/exams/{late}", json={
        "epoch": "x", "base_revision": 0, "fingerprint": "0" * 64, "blobs": [], "data": {}})
    assert (answer.status_code, answer.json()["code"]) == (403, "premium_inactive")
    web.state.devices.grant(user["email"], 30)
    assert home.account.renew() and home.run()["sent"] == 1 and not home.error
    print("PASS offline and plan: retry, download without a plan, server-side plan check")


def verify_background():
    on(school)
    exam_sync.UPLOAD_DELAY, saved = 0.05, exam_sync.UPLOAD_DELAY
    exam_id = make_exam(school, "자동 올리기", "ㅁ")
    school.sync.touch()
    until = time.monotonic() + 5
    while time.monotonic() < until and exam_id not in school.sync._base(school.owner):
        time.sleep(0.02)
    assert exam_id in school.sync._base(school.owner)
    exam_sync.UPLOAD_DELAY = 60
    school.update(exam_id, title="닫기 직전")
    school.sync.touch()
    started = time.monotonic()
    assert school.sync.close(10) and time.monotonic() - started < 5, "closing sends at once"
    home.run()
    assert home.exam(exam_id)["title"] == "닫기 직전"

    # Edited while an upload is running, then closed: the second edit goes out too.
    school.sync = exam_sync.ExamSync(school.exams, school.account)
    on(school)
    real, uploading, resume = school.sync._request, threading.Event(), threading.Event()

    def slow(method, path, **options):
        answer = real(method, path, **options)
        if method == "PUT" and not uploading.is_set():
            uploading.set()
            assert resume.wait(5)
        return answer

    school.sync._request = slow
    exam_sync.UPLOAD_DELAY = 0
    school.update(exam_id, title="올리는 중")
    school.sync.touch()
    assert uploading.wait(5)
    exam_sync.UPLOAD_DELAY = 60
    school.update(exam_id, title="올리는 중에 고침")
    school.sync.touch()
    threading.Timer(0.2, resume.set).start()
    assert school.sync.close(10)
    exam_sync.UPLOAD_DELAY = saved
    home.run()
    assert home.exam(exam_id)["title"] == "올리는 중에 고침"
    print("PASS background: uploads after edits and before closing")


def verify_server_rules():
    stranger = PC("stranger", account("stranger"))
    assert stranger.enable()["received"] == 0 and stranger.titles() == []
    with web.state.store.connect() as db:
        exam_id = db.execute("SELECT id FROM cloud_exams WHERE owner_id=? AND data IS NOT NULL", (user["id"],)).fetchone()[0]
        sha = db.execute("SELECT sha FROM cloud_blobs WHERE owner_id=?", (user["id"],)).fetchone()[0]
    for path in (f"/api/cloud/exams/{exam_id}", f"/api/cloud/blobs/{sha}"):
        assert stranger.account.cloud("GET", path).status_code == 404
        assert home.account.cloud("GET", path).status_code == 200
        assert TestClient(web, base_url=SERVER).get(path).status_code == 401
    epoch = stranger.sync._settings(stranger.owner)["epoch"]
    body = {"epoch": epoch, "base_revision": 0, "fingerprint": "0" * 64, "blobs": [sha], "data": {}}
    answer = stranger.account.cloud("PUT", f"/api/cloud/exams/{exam_id}", json=body)
    assert answer.json() == {"code": "blobs_missing", "missing": [sha]}, "another account's image is not confirmed"
    assert stranger.account.cloud("PUT", f"/api/cloud/blobs/{sha}", content=b"other").status_code == 400
    assert stranger.account.cloud("PUT", "/api/cloud/blobs/..%2f..%2fweb.sqlite3", content=b"x").status_code in (404, 422)

    make_exam(stranger, "한도", "ㅂ"), make_exam(stranger, "한도 둘", "ㅅ")
    web_exams.MAX_EXAMS, saved = 1, web_exams.MAX_EXAMS
    assert stranger.run()["sent"] == 1 and stranger.error == "storage_full", "one full exam does not stop the rest"
    web_exams.MAX_EXAMS = saved
    assert stranger.run()["sent"] == 1 and not stranger.error

    # A hostile or damaged package cannot write outside the image folder or break the run.
    for ref in ({"$blob": "../../x", "type": ".png"}, {"$blob": "a" * 64, "type": ".exe"}):
        try:
            stranger.sync._unpack([ref], exam_sync.Counter())
        except ValueError:
            continue
        raise AssertionError(ref)
    print("PASS server rules: account isolation, sign-in, quota, damaged references")


def verify_images_and_erase():
    exam_id = make_exam(home, "그림", "ㅇ")
    on(home)
    path, sha = picture("green", "green.png")
    storage.update_problem(home.exam(exam_id)["items"][0]["id"], {"image_paths": [path]})
    home.run()
    stored = web.state.cloud._blob_path(user["id"], sha)
    assert stored.is_file()
    web_exams.BLOB_GRACE_SECONDS, saved = -1, web_exams.BLOB_GRACE_SECONDS
    home.exams.delete(home.owner, exam_id)
    home.run()
    assert not stored.exists(), "unused images leave the server"
    web_exams.BLOB_GRACE_SECONDS = saved

    browser = TestClient(web, base_url=SERVER, headers={"X-HWP-Request": "1", "Origin": SERVER})
    assert browser.delete("/api/cloud-usage").status_code == 401
    browser.cookies.set("hwp_session", web.state.store.session(user["id"]))
    assert browser.get("/api/cloud-usage").json()["exams"] > 0
    assert browser.delete("/api/cloud-usage").status_code == 200
    assert browser.get("/api/cloud-usage").json()["exams"] == 0
    assert not [x for x in (BASE / "web" / "exam_blobs" / user["id"]).rglob("*") if x.is_file()]
    mine = home.titles()
    home.run()
    assert home.error == "reset" and home.titles() == mine and mine, "erasing the server keeps every PC's exams"
    assert not home.sync.status(home.owner)["enabled"]
    make_exam(home, "지운 뒤", "ㅈ")
    assert home.run()["sent"] == 0 and browser.get("/api/cloud-usage").json()["exams"] == 0, "no silent re-upload"
    # Turning it on again is a fresh start.
    assert home.enable()["sent"] == len(home.titles()) and not home.error
    print("PASS images and erase: garbage collection, erase on the web, no silent re-upload")


def verify_export_parity():
    """The same exam exported on both PCs gives the same document."""
    os.environ["HWP_MAKE_ACCOUNT_SERVER"], os.environ["HWP_MAKE_ACCOUNT_PUBLIC_KEY"] = SERVER, KEY
    on(home)
    storage.DATA_DIR = (BASE / "main").resolve()
    from app import main

    first, second = PC("print-a", user), PC("print-b", user)

    def serve(pc):
        on(pc)
        main._LOCAL_AUTH, main._EXAMS, main._SYNC = pc.account, pc.exams, pc.sync
        return TestClient(main.app, base_url=LOCAL, client=("127.0.0.1", 50000), headers={"Origin": LOCAL})

    def document(pc, exam_id):
        client = serve(pc)
        exam = client.get(f"/api/exams/{exam_id}").json()
        answer = client.post("/api/export", json={
            "ids": [item["id"] for item in exam["items"]], "workspace": "premium", "format": "hwpx",
            "numbering_mode": exam["numbering_mode"], "start_number": exam["start_number"], "title": exam["title"]})
        assert answer.status_code == 200, answer.text
        files = sorted((pc.root / "exports").rglob("*.hwpx"), key=lambda path: path.stat().st_mtime)
        with zipfile.ZipFile(files[-1]) as archive:
            # The writer gives paragraphs and objects a new random id on every export.
            return {name: re.sub(rb'\b(id|instid|instId)="\d+"', b"", archive.read(name)) for name in archive.namelist()
                    if name.startswith(("Contents/section", "BinData/"))}

    client = serve(first)
    assert client.get("/api/exam-sync").json()["enabled"] is False
    stream = io.BytesIO()
    make_pdf(stream)
    created = client.post("/api/import", json={"kind": "pdf", "filename": "시험.pdf", "metadata": {},
                                               "data_base64": base64.b64encode(stream.getvalue()).decode()})
    assert created.status_code == 200, created.text
    ids = created.json()["ordered_ids"]
    assert ids, created.json()
    exam = client.post("/api/exams", json={"title": "인쇄", "items": [{"id": key, "label": ""} for key in ids]}).json()
    assert client.post("/api/problems/%d/images" % ids[0], json={
        "filename": "추가.png", "data_base64": base64.b64encode(png("orange")).decode()}).status_code == 200
    assert client.put("/api/exam-sync", json={"enabled": True}).json()["enabled"]
    sent = client.post("/api/exam-sync", json={"open": exam["id"]}).json()
    assert sent["result"]["sent"] >= 1 and not sent["error"], sent
    client = serve(second)
    client.put("/api/exam-sync", json={"enabled": True})
    assert client.post("/api/exam-sync", json={}).json()["result"]["received"] >= 1
    left, right = document(first, exam["id"]), document(second, exam["id"])
    assert left == right and any(name.startswith("BinData/") for name in left), [name for name in left if left[name] != right.get(name)]
    print("PASS export parity: imported PDF exam prints identically on the second PC")


def png(color):
    stream = io.BytesIO()
    Image.new("RGB", (60, 40), color).save(stream, "PNG")
    return stream.getvalue()


def make_pdf(stream):
    import fitz

    document = fitz.open()
    page = document.new_page()
    for index, line in enumerate(["1. Find the value of 2+2.", "(1) 3  (2) 4  (3) 5", "2. Find the value of 3+3.", "(1) 5  (2) 6  (3) 7"]):
        page.insert_text((60, 80 + index * 40), line, fontsize=12)
    page.insert_image(fitz.Rect(60, 260, 180, 340), stream=png("purple"))
    stream.write(document.tobytes())


if __name__ == "__main__":
    try:
        verify_first_copy()
        exam = verify_edits()
        verify_conflicts(exam)
        verify_deletes()
        verify_offline_and_plan()
        verify_background()
        verify_server_rules()
        verify_images_and_erase()
        for item in web.state.devices.list(user["id"])["items"]:
            web.state.devices.remove(user["id"], item["id"])
        verify_export_parity()
        print("EXAM_SYNC_OK")
    finally:
        gc.collect()
        RUNTIME.cleanup()
