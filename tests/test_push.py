"""通知：加密对不对，什么时候发、发给谁、写什么。"""
import asyncio
import base64
import importlib.util
import json
import sys
import types
from concurrent.futures import ThreadPoolExecutor

import pytest

def go(work):
    """换个线程跑：测页面的工具占着这条线程的事件循环。"""
    with ThreadPoolExecutor(1) as other:
        return other.submit(asyncio.run, work).result()


PHONE = {"endpoint": "https://web.push.apple.com/x", "device": "me", "p256dh": "k", "auth": "a"}
unb64 = lambda t: base64.urlsafe_b64decode(t + "=" * (-len(t) % 4))


@pytest.fixture
def push(extension, tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "server", types.SimpleNamespace(PromptServer=None))
    spec = importlib.util.spec_from_file_location("push_under_test", extension / "push.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for name, file in [("HERE", ""), ("KEY", "key.json"), ("PHONES", "phones.json")]:
        monkeypatch.setattr(module, name, str(tmp_path / file))
    return module


# ---------- 加密 ----------

PUBLIC = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
AUTH = "BTBZMqHH6r4Tts7J_aSIgg"


def test_encryption_matches_the_standard(push):
    """RFC 8291 第 5 节的例子，一个字节都不能差。"""
    private = int.from_bytes(unb64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big")
    got = push.encrypt(b"When I grow up, I want to be a watermelon", PUBLIC, AUTH, private, unb64("DGv6ra1nlYgDCS1FRnbzlw"))
    assert got == unb64("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_"
                        "yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")


def test_same_text_never_looks_the_same(push):
    assert push.encrypt(b"hi", PUBLIC, AUTH) != push.encrypt(b"hi", PUBLIC, AUTH)


def test_gcm_agrees_with_a_real_library(push):
    aead = pytest.importorskip("cryptography.hazmat.primitives.ciphers.aead")
    for size in (0, 1, 15, 16, 17, 200):
        key, nonce, text = bytes(range(16)), bytes(range(12)), bytes(i % 251 for i in range(size))
        assert push._gcm(key, nonce, text) == aead.AESGCM(key).encrypt(nonce, text, None)


def test_broken_keys_are_refused(push):
    with pytest.raises(ValueError):
        push.encrypt(b"x", base64.urlsafe_b64encode(b"\4" + b"\1" * 64).decode(), AUTH)


# ---------- 什么时候发 ----------

OK = {"status": {"status_str": "success", "messages": []}}
STOPPED = {"status": {"status_str": "error", "messages": [["execution_interrupted", {}]]}}
MEMORY = {"status": {"status_str": "error", "messages": [["execution_error", {"exception_type": "torch.OutOfMemoryError", "exception_message": "x"}]]}}


def task(label="", device="me", client="mobile-a", name="alpha"):
    return {"client_id": client, "mobile_task": {"device": device, "label": label, "name": name}}


def run(push, tasks, results, **want):
    """任务按顺序一个个结束，返回这台手机收到的通知。"""
    watcher, alive, got = push.Watcher(), dict(tasks), []
    watcher.step(alive, None)
    for name in tasks:
        del alive[name]
        for e in watcher.step(alive, lambda t: results.get(t, OK)):
            got.append(push.message({**PHONE, "want": want}, e))
    return [(m[0], m[1]) for m in got if m]


FOUR = {f"{i}bcd-long-id": task(f"{i}/4") for i in range(1, 5)}


def test_one_message_per_picture_with_its_number(push):
    assert run(push, FOUR, {}) == [("画好了 1/4", "#1BCD"), ("画好了 2/4", "#2BCD"), ("画好了 3/4", "#3BCD"), ("全部画好了，共 4 张", "#4BCD")]


def test_every_picture_gets_its_own_entry(push):
    events = [e for e in push.Watcher().step({}, None)]
    watcher = push.Watcher()
    watcher.step(FOUR, None)
    events = watcher.step({}, lambda t: OK)
    assert len({push.message(PHONE, e)[2] for e in events}) == 4, "标签一样的话，后一条会顶掉前一条"


def test_only_when_all_are_done(push):
    assert run(push, FOUR, {}, mode="all") == [("全部画好了", "共 4 张")]


def test_none_still_reports_failures(push):
    assert run(push, FOUR, {"2bcd-long-id": MEMORY}, mode="none") == [("没出成 2/4", "#2BCD · 显存不够")]
    assert run(push, FOUR, {"2bcd-long-id": MEMORY}, mode="none", failed=False) == []


def test_cancelled_tasks_are_silent(push):
    results = {"3bcd-long-id": STOPPED, "4bcd-long-id": {}}
    assert [m[0] for m in run(push, FOUR, results)] == ["画好了 1/4", "画好了 2/4"]
    assert run(push, FOUR, results, mode="all") == [("全部画好了", "共 2 张")], "最后一张取消了也要说前面的画好了"
    assert run(push, FOUR, dict.fromkeys(FOUR, STOPPED), mode="all") == []


def test_names_are_only_shown_when_asked(push):
    one = {"abcd1": task(name="alpha")}
    assert run(push, one, {}) == [("画好了", "#ABCD")]
    assert run(push, one, {}, names=True) == [("画好了", "alpha · #ABCD")]


def test_other_devices_are_reported_once_and_only_when_asked(push):
    tasks = {"a": task(device="tablet", client="mobile-b"), "b": task(device="tablet", client="mobile-b"), "c": {"client_id": "desktop"}}
    assert run(push, tasks, {}) == []
    assert run(push, tasks, {}, others=True) == [("其他设备的任务跑完了", "共 2 个"), ("电脑上的任务跑完了", "共 1 个")]


def test_phones_saved_by_older_versions_still_work(push):
    push._save(push.PHONES, ["https://web.push.apple.com/old"])
    old = push.phones()[0]
    watcher = push.Watcher()
    watcher.step(FOUR, None)
    assert [bool(push.message(old, e)) for e in watcher.step({}, lambda t: OK)] == [False, False, False, True]


# ---------- 接口 ----------

class Request:
    def __init__(self, **body):
        self.body = body

    async def json(self):
        return self.body


@pytest.fixture
def sent(push, monkeypatch):
    out = []

    async def send(endpoint, body=b""):
        out.append((endpoint, body))
        return 201
    monkeypatch.setattr(push, "_send", send)
    return out


def good(**more):
    return Request(endpoint=PHONE["endpoint"], device="me", p256dh=PUBLIC, auth=AUTH, **more)


def test_turning_on_sends_a_sample_and_changing_settings_does_not(push, sent):
    go(push.on(good()))
    assert len(sent) == 1 and len(sent[0][1]) > 100
    go(push.on(good(quiet=True, want={"mode": "all", "names": 1, "evil": "x"})))
    assert len(sent) == 1
    [phone] = push.phones()
    assert phone["want"] == {**push.DEFAULT, "mode": "all", "names": True}


def test_a_new_address_replaces_the_old_one_of_the_same_phone(push, sent):
    go(push.on(good()))
    go(push.on(Request(endpoint="https://web.push.apple.com/new", device="me", p256dh=PUBLIC, auth=AUTH, quiet=True)))
    assert [p["endpoint"] for p in push.phones()] == ["https://web.push.apple.com/new"]


@pytest.mark.parametrize("bad", [{"endpoint": "https://evil.com/x"}, {"endpoint": PHONE["endpoint"], "p256dh": "AAAA", "auth": AUTH},
                                 {"endpoint": PHONE["endpoint"], "p256dh": PUBLIC}])
def test_bad_requests_are_refused(push, sent, bad):
    with pytest.raises(push.web.HTTPBadRequest):
        go(push.on(Request(**bad)))
    assert not sent and not push.phones()


def test_no_message_while_looking(push, sent):
    go(push.looking(Request(device="me")))
    assert push._looking(PHONE, push.seen["me"] - 1)
    assert not push._looking({**PHONE, "device": "other"}, push.seen["me"] - 1)
