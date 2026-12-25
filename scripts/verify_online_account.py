"""Premium online login: the local app talks to the real account server in-process.

Uses temporary data directories and separate fake clocks for the server and the
PC, so days pass instantly and no network or existing account is touched.
"""

from __future__ import annotations

import base64
import gc
import json
import os
from pathlib import Path
import sys
import tempfile
import time as real_time
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
RUNTIME = tempfile.TemporaryDirectory(prefix="hwp-online-account-")
BASE = Path(RUNTIME.name)
SERVER = "http://127.0.0.1:8788"
LOCAL = "http://127.0.0.1"
os.environ["HWP_MAKE_DATA_DIR"] = str(BASE / "app")
os.environ["HWP_WEB_DATA_DIR"] = str(BASE / "unused-web")
os.environ.pop("HWP_WEB_SIGNING_KEY", None)

from fastapi.testclient import TestClient
import httpx

from app import online_account, premium_lease, web_devices
from app.web_main import create_app

DAY = 86400
PASSWORD = "isolated-test-password-2026"


class Clock:
    """Stands in for the ``time`` module inside one side of the conversation."""

    def __init__(self):
        self.shift = 0.0
        self.localtime = real_time.localtime
        self.sleep = real_time.sleep

    def time(self):
        return real_time.time() + self.shift

    def monotonic(self):
        return real_time.monotonic() + self.shift


server_clock, pc_clock = Clock(), Clock()
web_devices.time = server_clock
online_account.time = pc_clock


def both_clocks(days):
    server_clock.shift += days * DAY
    pc_clock.shift += days * DAY


class Network:
    """The app's HTTP client, with a cable that can be unplugged."""

    def __init__(self, client):
        self.client, self.mode, self.calls = client, "online", 0

    def post(self, url, **options):
        self.calls += 1
        if self.mode == "offline":
            raise httpx.ConnectError("offline")
        if self.mode == "portal":  # a school login page answering for every site
            return httpx.Response(401, text="<html>login</html>")
        if self.mode == "proxy":
            return httpx.Response(401, json={"detail": "blocked"})
        return self.client.post(url, **options)


web = create_app(BASE / "web", worker_enabled=False, origin=SERVER)
devices = web.state.devices
teacher = web.state.store.create_user("teacher@example.test", "김교사", PASSWORD)
other = web.state.store.create_user("other@example.test", "Other", PASSWORD)
public_key = premium_lease.public_key(devices.private_key())


def browser(user):
    client = TestClient(web, base_url=SERVER, headers={"X-HWP-Request": "1", "Origin": SERVER})
    client.cookies.set("hwp_session", web.state.store.session(user["id"]))
    return client


teacher_web, other_web = browser(teacher), browser(other)


def new_pc(name):
    network = Network(TestClient(web, base_url=SERVER))
    return online_account.OnlineAccount(BASE / name, SERVER, [public_key], http=network), network


def link(account, client, decision="approve"):
    started = account.start_link()
    assert account.poll_link() == {"status": "pending"}
    response = client.post(f"/api/device-links/{started['code']}/{decision}")
    return response, started


def settle(account):
    if account._background:
        account._background.join(10)


def expect(call, status, code):
    try:
        call()
    except Exception as error:  # HTTPException from local_auth
        assert (error.status_code, error.detail["code"]) == (status, code), error.detail
    else:
        raise AssertionError(f"expected {status} {code}")


def request(method="POST", peer="127.0.0.1"):
    return SimpleNamespace(
        method=method, client=SimpleNamespace(host=peer), headers={"origin": LOCAL}, base_url=LOCAL + "/")


def verify_lease():
    private, now = premium_lease.new_private_key(), 1_000_000.0
    key, dev = premium_lease.public_key(private), "a" * 32
    make = lambda until: premium_lease.issue(
        private, account="u", name="이름", installation=dev, premium_until=until, now=now)
    token = make(now + 100 * DAY)
    lease = premium_lease.verify(token, [public_key, key], dev)
    assert lease["features"] == list(premium_lease.FEATURES)
    assert (lease["exp"] - now, lease["offline_until"] - now) == (7 * DAY, 14 * DAY)
    assert premium_lease.verify(make(now + 3 * DAY), [key], dev)["offline_until"] == now + 3 * DAY, "paid time only"
    assert not premium_lease.verify(make(now - 1), [key], dev)["features"]
    assert not premium_lease.verify(make(None), [key], dev)["features"]
    body, signature = token.split(".")
    longer = {**lease, "offline_until": now + 9999 * DAY}
    forged = base64.urlsafe_b64encode(json.dumps(longer).encode()).decode().rstrip("=") + "." + signature
    for bad, keys, device in (
        (forged, [key], dev), (token, [public_key], dev), (token, [key], "b" * 32),
        (body, [key], dev), ("", [key], dev), (None, [key], dev), ("가.나", [key], dev), ("a.b", [key], dev),
    ):
        try:
            premium_lease.verify(bad, keys, device)
        except premium_lease.LeaseError:
            continue
        raise AssertionError(f"accepted {bad!r}")
    print("PASS lease: signature, device binding, key rotation, paid-time cap, malformed input")


def verify_linking():
    pc, network = new_pc("linking")
    assert pc.status()["authenticated"] is False and network.calls == 0, "signed out must stay offline"
    expect(lambda: pc.require_user(request()), 401, "login_required")

    # Approval needs a signed-in browser, and a refused or used code is spent.
    started = pc.start_link()
    assert started["url"] == f"{SERVER}/#device={started['code']}"
    anonymous = TestClient(web, base_url=SERVER, headers={"X-HWP-Request": "1", "Origin": SERVER})
    assert anonymous.post(f"/api/device-links/{started['code']}/approve").status_code == 401
    assert teacher_web.get(f"/api/device-links/{started['code'].lower().replace('-', ' ')}").json()["code"] == started["code"]
    assert teacher_web.post(f"/api/device-links/{started['code']}/deny").status_code == 200
    assert pc.poll_link() == {"status": "denied"} and pc.poll_link() == {"status": "expired"}
    assert teacher_web.get(f"/api/device-links/{started['code']}").status_code == 404

    started = pc.start_link()
    server_clock.shift += web_devices.LINK_SECONDS + 1
    assert teacher_web.post(f"/api/device-links/{started['code']}/approve").status_code == 404
    assert pc.poll_link() == {"status": "expired"}
    server_clock.shift -= web_devices.LINK_SECONDS + 1

    # Signed in without a plan: exams can be read, not edited.
    response, _ = link(pc, teacher_web)
    assert response.status_code == 200
    network.mode = "offline"
    assert pc.poll_link() == {"status": "pending", "offline": True}, "a dropped connection keeps the code"
    network.mode = "online"
    done = pc.poll_link()
    assert done["status"] == "approved" and done["session"]["account"]["state"] == "inactive"
    assert done["session"]["user"] == {"name": "김교사"} and not done["session"]["premium_access"]
    assert pc.require_user(request("GET"), premium=False)["owner"] == "account:" + teacher["id"]
    expect(lambda: pc.require_user(request()), 403, "premium_inactive")

    # A grant is picked up by "이용권 다시 확인".
    devices.grant("Teacher@example.test", 30)
    assert pc.renew() and pc.status()["premium_access"]
    assert pc.require_user(request())["owner"] == "account:" + teacher["id"]
    expect(lambda: pc.require_user(request(peer="192.0.2.7")), 403, "local_access_required")
    expect(lambda: pc.require_user(None), 403, "local_access_required")
    foreign = request()
    foreign.headers["origin"] = "https://other.example"
    expect(lambda: pc.require_user(foreign), 403, "same_origin_required")

    # The credential is stored hashed on the server.
    credential = pc._load()["credential"]
    assert credential.encode() not in (BASE / "web" / "web.sqlite3").read_bytes()
    assert teacher_web.get("/api/me").json()["premium"]["active"] is True
    assert other_web.get("/api/me").json()["premium"] == {"active": False, "until": None}
    print("PASS linking: approve, deny, expiry, sign-in required, plan gate, local-only access")
    return pc, network


def verify_offline(pc, network):
    settle(pc)
    calls = network.calls
    pc.status(), pc.require_user(request())
    settle(pc)
    assert network.calls == calls, "no traffic before a day has passed"

    both_clocks(1.1)
    assert pc.status()["premium_access"]
    settle(pc)
    assert network.calls == calls + 1, "one renewal a day"

    # Offline or behind a captive portal: works for 14 days, says so after 7, then locks.
    for mode in ("offline", "portal", "proxy"):
        network.mode = mode
        both_clocks(6.5)
        assert pc.status()["account"]["state"] == "active", mode
        settle(pc)
        both_clocks(1)
        state = pc.status()
        assert state["premium_access"] and state["account"]["state"] == "offline"
        assert "까지는 연결 없이도" in state["account"]["notice"]
        settle(pc)
        both_clocks(7)
        assert pc.status()["account"]["state"] == "recheck", mode
        expect(lambda: pc.require_user(request()), 403, "premium_recheck")
        assert pc.require_user(request("GET"), premium=False)["owner"], "saved exams stay readable"
        assert pc.status()["authenticated"], "an unreachable server never signs the user out"
        before = network.calls
        for _ in range(5):
            pc.status()
        assert network.calls == before, "a locked screen must not hammer the server"
        network.mode = "online"
        devices.grant("teacher@example.test", 30)
        assert pc.renew() and pc.status()["account"]["state"] == "active"
    print("PASS offline: daily renewal, 7-day notice, 14-day limit, captive portal, recovery")


def verify_clock(pc, network):
    network.mode = "offline"
    both_clocks(2)
    pc.status()
    settle(pc)
    pc_clock.shift -= 1.5 * DAY
    assert pc.status()["account"]["state"] == "clock", "turning the clock back must not add offline time"
    expect(lambda: pc.require_user(request()), 403, "premium_clock")
    network.mode = "online"
    assert pc.renew()
    assert pc.status()["account"]["state"] == "active", "a wrong but steady clock works after one online check"
    pc_clock.shift += 1.5 * DAY
    assert pc.renew() and pc.status()["account"]["state"] == "active"
    # Editing the stored state cannot extend a lease either.
    pc._save(lease=pc._load()["lease"][:-4] + "AAAA")
    network.mode = "offline"
    assert not pc.status()["premium_access"]
    network.mode = "online"
    assert pc.renew() and pc.status()["premium_access"]
    print("PASS clock: rollback locks, steady wrong clock works, damaged lease recovers online")


def verify_devices(pc, network):
    more = [new_pc(f"pc{n}") for n in range(2, 5)]
    for account, _ in more[:2]:
        assert link(account, teacher_web)[0].status_code == 200
        assert account.poll_link()["status"] == "approved"
    refused, started = link(more[2][0], teacher_web)
    assert refused.status_code == 409 and "3대" in refused.json()["detail"]
    items = teacher_web.get("/api/devices").json()["items"]
    assert len(items) == 3
    assert other_web.get("/api/devices").json()["items"] == []
    assert other_web.delete(f"/api/devices/{items[0]['id']}").status_code == 404
    # Linking the same PC again reuses its slot.
    assert link(more[0][0], teacher_web)[0].status_code == 200
    assert more[0][0].poll_link()["status"] == "approved"
    assert len(teacher_web.get("/api/devices").json()["items"]) == 3
    # Sign-out frees a slot, and the waiting request can then be approved.
    more[1][0].sign_out()
    assert not more[1][0].status()["authenticated"]
    assert teacher_web.post(f"/api/device-links/{started['code']}/approve").status_code == 200
    assert more[2][0].poll_link()["status"] == "approved"
    # Removal on the web signs that PC out at its next check, and only that PC.
    for item in teacher_web.get("/api/devices").json()["items"]:
        assert teacher_web.delete(f"/api/devices/{item['id']}").status_code == 200
    assert pc.status()["premium_access"], "removal reaches the PC with its next renewal"
    assert pc.renew() and not pc.status()["authenticated"]
    # Ending the plan locks editing after the next check but keeps the login.
    assert link(pc, teacher_web)[0].status_code == 200
    assert pc.poll_link()["session"]["premium_access"]
    devices.end("teacher@example.test")
    assert pc.renew() and pc.status()["account"]["state"] == "inactive" and pc.status()["authenticated"]
    devices.grant("teacher@example.test", 30)
    assert pc.renew() and pc.status()["premium_access"]
    print("PASS devices: limit of 3, slot reuse, sign-out, web removal, plan end")


def verify_app():
    """The whole local app in online mode: exams per account, export gate, basic untouched."""
    os.environ["HWP_MAKE_ACCOUNT_SERVER"] = SERVER
    os.environ["HWP_MAKE_ACCOUNT_PUBLIC_KEY"] = public_key
    from app import main, storage

    account = main._LOCAL_AUTH
    assert isinstance(account, online_account.OnlineAccount)
    network = account._http = Network(TestClient(web, base_url=SERVER))
    problem = storage.create_problem({"number": "27", "stem": "27. Basic question", "answer": "3"})
    draft = {"title": "시험", "items": [{"id": problem["id"], "label": "27"}]}
    premium = {"ids": [problem["id"]], "workspace": "premium", "numbering_mode": "sequential", "format": "docx"}
    basic = {"ids": [problem["id"]], "format": "docx"}
    with TestClient(main.app, base_url=LOCAL, client=("127.0.0.1", 50000), headers={"Origin": LOCAL}) as client:
        def sign_in(user_web):
            started = client.post("/api/session/link").json()
            assert "device_code" not in started, "the secret stays out of the page"
            assert user_web.post(f"/api/device-links/{started['code']}/approve").status_code == 200
            assert client.post("/api/session/link/poll").json()["status"] == "approved"

        assert client.get("/api/session").json()["mode"] == "online_account"
        assert client.get("/api/premium-capabilities").json()["mode"] == "online_account"
        assert client.post("/api/session/setup", json={"name": "x", "password": PASSWORD}).status_code == 404
        assert client.get("/api/exams").status_code == 401
        assert client.post("/api/export", json=basic).status_code == 200, "basic needs no login"
        assert client.post("/api/session/link", headers={"Origin": "https://other.example"}).status_code == 403

        sign_in(teacher_web)
        exam = client.post("/api/exams", json=draft)
        assert exam.status_code == 201, exam.text
        path = f"/api/exams/{exam.json()['id']}"
        assert client.post("/api/export", json=premium).status_code == 200

        network.mode = "offline"
        both_clocks(15)
        assert client.get(path).status_code == 200 and len(client.get("/api/exams").json()["exams"]) == 1
        for response in (
            client.put(path, json={**draft, "expected_revision": 1}), client.post("/api/exams", json=draft),
            client.post(path + "/duplicate"), client.post("/api/export", json=premium),
            client.post("/api/preview", json=premium),
        ):
            assert response.status_code == 403 and response.json()["detail"]["code"] == "premium_recheck", response.text
        assert client.post("/api/export", json=basic).status_code == 200, "basic survives a lapsed lease"
        refused = client.post("/api/session/refresh")
        assert refused.status_code == 503 and refused.json()["detail"]["code"] == "account_server_unavailable"

        network.mode = "online"
        assert client.post("/api/session/refresh").json()["premium_access"]
        assert client.put(path, json={**draft, "expected_revision": 1}).status_code == 200

        # Another account on the same PC does not see these exams.
        assert client.post("/api/session/logout").json()["authenticated"] is False
        sign_in(other_web)
        assert client.get("/api/exams").json()["exams"] == [] and client.get(path).status_code == 404
        assert client.delete(path).status_code == 404
    print("PASS app: account-scoped exams, premium gate, offline reading, basic conversion unaffected")


def verify_configuration():
    keep = {key: os.environ.pop(key, None) for key in ("HWP_MAKE_ACCOUNT_SERVER", "HWP_MAKE_ACCOUNT_PUBLIC_KEY")}
    try:
        assert online_account.from_environment(BASE / "none") is None and not (BASE / "none").exists()
        os.environ["HWP_MAKE_ACCOUNT_PUBLIC_KEY"] = public_key
        for bad in ("http://example.test", "example.test", "ftp://example.test"):
            os.environ["HWP_MAKE_ACCOUNT_SERVER"] = bad
            try:
                online_account.from_environment(BASE / "none")
            except RuntimeError:
                continue
            raise AssertionError(bad)
    finally:
        for key, value in keep.items():
            os.environ.pop(key, None)
            if value:
                os.environ[key] = value
    print("PASS configuration: off by default, https required")


if __name__ == "__main__":
    try:
        verify_lease()
        verify_configuration()
        pc, network = verify_linking()
        verify_offline(pc, network)
        verify_clock(pc, network)
        verify_devices(pc, network)
        pc.sign_out()
        for item in teacher_web.get("/api/devices").json()["items"]:
            teacher_web.delete(f"/api/devices/{item['id']}")
        verify_app()
        print("ONLINE_ACCOUNT_OK")
    finally:
        gc.collect()
        RUNTIME.cleanup()
