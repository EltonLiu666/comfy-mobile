"""在线更新：装坏了要能退回，不能碰密钥。"""
import asyncio
import importlib.util
import io
import json
import shutil
import threading
import zipfile

import pytest

NEW = "99.0.0"


@pytest.fixture
def installed(extension, tmp_path, monkeypatch):
    """复制一份扩展，当成已经装好的旧版本。"""
    folder = tmp_path / "comfy_mobile"
    shutil.copytree(extension, folder, ignore=shutil.ignore_patterns(".git", "tests", "__pycache__", "https", "push", "backup"))
    info = json.loads((folder / "version.json").read_text(encoding="utf-8"))
    info["version"] = "1.0.0"
    (folder / "version.json").write_text(json.dumps(info), encoding="utf-8")
    (folder / "https").mkdir()
    (folder / "https" / "key.pem").write_text("SECRET")
    spec = importlib.util.spec_from_file_location("update_under_test", folder / "update.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.folder = folder
    return module


def contents(folder):
    return {str(p.relative_to(folder)): p.read_bytes() for p in folder.rglob("*")
            if p.is_file() and not {"__pycache__", "backup"} & set(p.relative_to(folder).parts)}


def package(module, version=NEW, change=None, remove=(), outside=None):
    files = {str(p.relative_to(module.folder).as_posix()): p.read_bytes() for p in module.folder.rglob("*")
             if p.is_file() and not {"__pycache__", "https"} & set(p.relative_to(module.folder).parts)}
    info = json.loads(files["version.json"])
    info["version"] = version
    info["history"].insert(0, {"version": version, "date": "2099-01-01", "notes": ["test"]})
    files |= {"version.json": json.dumps(info).encode(), **(change or {})}
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, "w") as z:
        for name, data in files.items():
            if name not in remove:
                z.writestr(f"comfy-mobile-main/comfy_mobile/{name}", data)
        if outside:
            z.writestr(outside, "x")
    return raw.getvalue()


def install(module, raw):
    module._get = lambda *args: raw
    return module._install()


def test_new_version_is_installed_and_secrets_stay(installed):
    install(installed, package(installed, change={"web/js/app.js": b"// new", "https/key.pem": b"STOLEN"}))
    assert installed.current() == NEW
    assert (installed.folder / "web/js/app.js").read_bytes() == b"// new"
    assert (installed.folder / "https/key.pem").read_text() == "SECRET"


@pytest.mark.parametrize("bad", [
    {"change": {"trash.py": b"def ("}},                                   # 坏掉的 Python
    {"remove": ["web/index.html"]},                                       # 少了文件
    {"outside": "comfy-mobile-main/comfy_mobile/../../evil.txt"},         # 想写到外面去
])
def test_bad_packages_change_nothing(installed, bad):
    raw, before = package(installed, **bad), contents(installed.folder)
    with pytest.raises(Exception):
        install(installed, raw)
    assert contents(installed.folder) == before


def test_not_a_zip_changes_nothing(installed):
    before = contents(installed.folder)
    with pytest.raises(Exception):
        install(installed, b"<html>")
    assert contents(installed.folder) == before


def test_failure_halfway_restores_the_old_version(installed):
    raw = package(installed, change={"trash.py": b"# new", "web/js/app.js": b"// new", "web/js/added.js": b"//", "web/sw.js": b"// new"})
    before, put, calls = contents(installed.folder), installed._put, []

    def fail_on_third(path, data):
        calls.append(path)
        if len(calls) == 3:
            raise PermissionError("in use")
        put(path, data)
    installed._put = fail_on_third
    with pytest.raises(Exception):
        install(installed, raw)
    assert contents(installed.folder) == before


# ---------- 电脑自己查新版 ----------

def watch(module, answers, rounds):
    """让它连着查几次，返回告诉过页面哪些版本、每次之前等了多久。answers 是每次查到的版本，None 是没网。"""
    told, waits, answers = [], [], iter(answers)

    def get(*args):
        version = next(answers)
        if version is None:
            raise OSError("no network")
        return json.dumps({"version": version, "history": [{"version": version, "date": "", "notes": ["x"]}]}).encode()

    async def tell(news):
        told.append(news["latest"])

    async def pause(seconds):
        waits.append(seconds)
        if len(waits) > rounds:
            raise asyncio.CancelledError

    module._get, module.tell, module._pause = get, tell, pause

    async def run():
        try:
            await module._watch()
        except asyncio.CancelledError:
            pass

    thread = threading.Thread(target=lambda: asyncio.run(run()))   # Playwright 占着主线程的事件循环
    thread.start()
    thread.join(20)
    return told, waits


def test_computer_checks_after_starting_and_every_hour(installed):
    told, waits = watch(installed, ["1.0.0", "1.0.2", "1.0.2", "1.0.3"], 4)
    assert told == ["1.0.2", "1.0.3"], "每个新版只说一次"
    assert waits[0] < 60 and set(waits[1:]) == {3600}


def test_no_network_is_tried_again_sooner(installed):
    told, waits = watch(installed, [None, "1.0.2"], 2)
    assert told == ["1.0.2"] and waits[1] < 3600


def test_opening_the_page_checks_at_once_but_not_every_time(installed):
    asked = []

    def get(*args):
        asked.append(1)
        return json.dumps({"version": "1.0.0", "history": []}).encode()

    installed._get, installed.FIRST = get, 1000

    async def run():
        job = asyncio.create_task(installed._watch())
        for _ in range(3):   # 连着刷新三次
            await installed.version(None)
            await asyncio.sleep(0.3)
        job.cancel()

    thread = threading.Thread(target=lambda: asyncio.run(run()))
    thread.start()
    thread.join(20)
    assert len(asked) == 1


def test_development_version_never_checks(installed):
    info = json.loads((installed.folder / "version.json").read_text(encoding="utf-8"))
    (installed.folder / "version.json").write_text(json.dumps({**info, "version": "1.1.0-dev"}), encoding="utf-8")
    assert watch(installed, [], 2)[0] == []


def test_installing_forgets_the_found_version(installed):
    watch(installed, [NEW], 1)
    assert installed._found["latest"] == NEW
    assert install(installed, package(installed))["state"] == "ok"
    assert installed._found is None
