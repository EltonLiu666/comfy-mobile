"""检查和安装更新。只换 comfy_mobile 自己的文件，不碰 ComfyUI、模型、图片，也不碰密钥。

发新版：改好代码，在 version.json 的 history 最前面加一条，version 改成一样的，推到 GitHub 就行。
电脑自己查新版：启动后、每小时、还有打开页面时各查一次，查到了就告诉所有开着的页面。
版本号带 -dev 的是开发版，不检查也不安装更新，免得被正式版盖掉。上线时记得去掉。
"""
import asyncio
import io
import json
import logging
import os
import re
import shutil
import time
import urllib.request
import zipfile

from aiohttp import web

REPO = "EltonLiu666/comfy-mobile"
INFO = f"https://raw.githubusercontent.com/{REPO}/main/comfy_mobile/version.json"
PACK = f"https://codeload.github.com/{REPO}/zip/refs/heads/main"
HERE = os.path.dirname(os.path.abspath(__file__))
BACKUP = os.path.join(HERE, "backup")  # 换掉的旧文件，只留最近一次
KEEP = {"https", "push", "backup", "__pycache__"}  # 密钥和本机的东西，更新包里有也不理
LIMIT = 30 * 1024 * 1024

_busy = asyncio.Lock()
_restart = False  # 换过 .py，要重启才生效
_found = None  # 查到的新版，就是 _check 的结果；没有新版是空的
FIRST, EVERY, AGAIN = 15, 3600, 600  # 启动后多久查、之后隔多久查、没查成隔多久再试，单位是秒
SOON = 300  # 打开页面时，离上次查不到这么久就不再查：GitHub 那边也有几分钟缓存，查了也一样
_last = float("-inf")  # 上次是什么时候查的
_wake = asyncio.Event()  # 有人打开页面，不等了，现在就查
tell = None  # 怎么告诉页面，由 __init__.py 给


def _parse(raw):
    data = json.loads(raw)
    _number(data["version"])
    return data


def _number(text):
    text = text.removesuffix("-dev")
    if not re.fullmatch(r"\d+(\.\d+){1,3}", text):
        raise ValueError(f"bad version: {text}")
    return tuple(int(n) for n in text.split("."))


def current():
    try:
        with open(os.path.join(HERE, "version.json"), encoding="utf-8") as f:
            return _parse(f.read())["version"]
    except (OSError, ValueError, KeyError, TypeError):
        return "0.0"


def is_dev():
    return current().endswith("-dev")


def _get(url, limit, wait):
    ask = urllib.request.Request(url, headers={"User-Agent": "comfy-mobile", "Cache-Control": "no-cache"})
    with urllib.request.urlopen(ask, timeout=wait) as r:
        data = r.read(limit + 1)
    if len(data) > limit:
        raise ValueError("too big")
    return data


def _unpack(raw):
    """读出包里 comfy_mobile 的文件，{相对路径: 内容}。路径不对劲的整包不要。"""
    files, size = {}, 0
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        for item in z.infolist():
            parts = item.filename.split("/")
            if item.is_dir() or len(parts) < 3 or parts[1] != "comfy_mobile":
                continue
            inner = parts[2:]
            if any(p in ("", ".", "..") or re.search(r'[\\:*?"<>|]', p) for p in inner):
                raise ValueError(f"bad path: {item.filename}")
            if inner[0].lower() in KEEP and len(inner) > 1:
                continue
            size += item.file_size
            if size > LIMIT:
                raise ValueError("too big")
            files["/".join(inner)] = z.read(item)
    for must in ("__init__.py", "update.py", "version.json", "web/index.html", "web/js/app.js"):
        if must not in files:
            raise ValueError(f"missing {must}")
    for name, data in files.items():
        if name.endswith(".py"):
            compile(data, name, "exec")  # 坏掉的代码会让 ComfyUI 打不开这个扩展，先挡住
    return files


def _path(root, name):
    return os.path.join(root, *name.split("/"))


def _same(path, data):
    try:
        with open(path, "rb") as f:
            return f.read().replace(b"\r\n", b"\n") == data.replace(b"\r\n", b"\n")
    except FileNotFoundError:
        return False


def _put(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    half = path + ".part"
    with open(half, "wb") as f:
        f.write(data)
    os.replace(half, path)


def _swap(files):
    """换文件。先备份，中途出错就全部换回去。返回换了哪些。"""
    changed = [n for n, data in files.items() if not _same(_path(HERE, n), data)]
    changed.sort(key=lambda n: n == "version.json")  # 版本号最后写
    shutil.rmtree(BACKUP, ignore_errors=True)
    old = [n for n in changed if os.path.isfile(_path(HERE, n))]
    for n in old:
        os.makedirs(os.path.dirname(_path(BACKUP, n)), exist_ok=True)
        shutil.copy2(_path(HERE, n), _path(BACKUP, n))
    done = []
    try:
        for n in changed:
            done.append(n)
            _put(_path(HERE, n), files[n])
    except OSError:
        for n in done:
            try:
                if n in old:
                    shutil.copy2(_path(BACKUP, n), _path(HERE, n))
                elif os.path.isfile(_path(HERE, n)):
                    os.remove(_path(HERE, n))
            except OSError:
                logging.exception("comfy_mobile: could not put back %s", n)
        raise
    return changed


def _install():
    global _restart, _found
    if is_dev():
        return {"state": "dev", "version": current(), "restart": _restart}
    files = _unpack(_get(PACK, LIMIT, 60))
    version = _parse(files["version.json"].decode("utf-8"))["version"]
    if _number(version) <= _number(current()):
        return {"state": "latest", "version": current(), "restart": _restart}
    changed = _swap(files)
    _found = None
    _restart = _restart or any(n.endswith(".py") for n in changed)
    logging.info("comfy_mobile: updated to %s (%d files)", version, len(changed))
    return {"state": "ok", "version": version, "restart": _restart}


def _check():
    global _found
    if is_dev():
        return {"state": "dev", "version": current(), "restart": _restart}
    data = _parse(_get(INFO, 200_000, 15).decode("utf-8"))
    mine = _number(current())
    news = [{"version": h["version"], "date": str(h.get("date", "")), "notes": [str(n) for n in h.get("notes", [])]}
            for h in data.get("history", []) if _number(h["version"]) > mine]
    result = {"state": "new" if _number(data["version"]) > mine else "latest", "version": current(), "latest": data["version"],
              "news": news[:20], "restart": _restart}
    _found = result if result["state"] == "new" else None
    return result


async def _pause(seconds):
    """等这么久，中间有人打开页面就提前醒。"""
    try:
        await asyncio.wait_for(_wake.wait(), seconds)
    except asyncio.TimeoutError:
        pass
    _wake.clear()


async def _watch():
    global _last
    wait = FIRST
    while True:
        await _pause(wait)
        wait = EVERY
        if is_dev() or _restart:
            continue
        before, _last = _found and _found["latest"], time.monotonic()
        try:
            async with _busy:
                await asyncio.to_thread(_check)
            if _found and _found["latest"] != before and tell:
                await tell(_found)
        except Exception as e:  # 没网很平常，不能影响出图
            logging.info("comfy_mobile: update check: %s", e)
            wait = AGAIN


async def start(app):
    app["comfy_mobile_update"] = asyncio.create_task(_watch())


async def _answer(work, request):
    if request.content_type != "application/json":  # 免得别的网页偷偷让浏览器来点
        raise web.HTTPUnsupportedMediaType()
    async with _busy:
        try:
            return web.json_response(await asyncio.to_thread(work))
        except PermissionError as e:
            logging.warning("comfy_mobile: update: %s", e)
            state = "locked"
        except OSError as e:  # 连不上、超时、证书不对都算
            logging.warning("comfy_mobile: update: %s", e)
            state = "offline"
        except Exception as e:
            logging.warning("comfy_mobile: update: %s", e)
            state = "bad"
    return web.json_response({"state": state, "version": current(), "restart": _restart})


async def version(request):
    """页面打开、重新连上时会问。先回手上有的，不让页面等；同时叫醒 _watch 去查。"""
    if time.monotonic() - _last > SOON:
        _wake.set()
    return web.json_response({"version": current(), "restart": _restart, "found": None if is_dev() else _found})


async def check(request):
    return await _answer(_check, request)


async def install(request):
    return await _answer(_install, request)
