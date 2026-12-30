"""出图后给手机发通知。

推送里什么内容都不带，只是叫醒手机，“作图完成”四个字写在手机那边的 sw.js 里。
所以苹果的服务器看不到提示词，也看不到图。电脑要能上网才发得出去。
"""
import asyncio
import base64
import hashlib
import json
import logging
import os
import secrets
import ssl
import time
from urllib.parse import urlsplit

import aiohttp
import certifi
from aiohttp import web

from server import PromptServer

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "push")
KEY, PHONES = os.path.join(HERE, "key.json"), os.path.join(HERE, "phones.json")
WAIT = 4  # 出完等几秒，手机说正看着就不发

# ---------- 签名用的 P-256，参数是公开标准 ----------
P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff
N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
G = (0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296,
     0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5)


def _add(a, b):
    if a is None:
        return b
    if b is None:
        return a
    if a[0] == b[0]:
        if (a[1] + b[1]) % P == 0:
            return None
        m = (3 * a[0] * a[0] - 3) * pow(2 * a[1], -1, P) % P
    else:
        m = (b[1] - a[1]) * pow(b[0] - a[0], -1, P) % P
    x = (m * m - a[0] - b[0]) % P
    return x, (m * (a[0] - x) - a[1]) % P


def _mul(k, point):
    out = None
    while k:
        if k & 1:
            out = _add(out, point)
        point = _add(point, point)
        k >>= 1
    return out


def _b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _load(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _save(path, value):
    os.makedirs(HERE, exist_ok=True)
    with open(path + ".part", "w", encoding="utf-8") as f:
        json.dump(value, f)
    os.replace(path + ".part", path)


def _secret():
    saved = _load(KEY, None)
    if not saved:
        saved = {"d": format(secrets.randbelow(N - 1) + 1, "064x")}
        _save(KEY, saved)
    return int(saved["d"], 16)


def public_key():
    x, y = _mul(_secret(), G)
    return _b64(b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big"))


def token(endpoint):
    """证明是这台电脑发的，苹果要求带。"""
    site = urlsplit(endpoint)
    head = _b64(json.dumps({"typ": "JWT", "alg": "ES256"}).encode())
    body = _b64(json.dumps({"aud": f"{site.scheme}://{site.netloc}", "exp": int(time.time()) + 12 * 3600,
                            "sub": "mailto:comfy@example.com"}).encode())
    text = f"{head}.{body}"
    z = int.from_bytes(hashlib.sha256(text.encode()).digest(), "big")
    d = _secret()
    while True:
        k = secrets.randbelow(N - 1) + 1
        r = _mul(k, G)[0] % N
        s = pow(k, -1, N) * (z + r * d) % N
        if r and s:
            return f"{text}.{_b64(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}"


# ---------- 发送 ----------

def allowed(endpoint):
    """只往苹果的推送地址发，免得被人拿来访问别的网址。"""
    try:
        site = urlsplit(endpoint)
        return site.scheme == "https" and site.port in (None, 443) and (site.hostname or "").endswith(".push.apple.com")
    except (ValueError, AttributeError, TypeError):
        return False


async def _send(endpoint):
    headers = {"Authorization": f"vapid t={token(endpoint)}, k={public_key()}", "TTL": "3600", "Urgency": "high"}
    ctx = ssl.create_default_context(cafile=certifi.where())
    try:
        async with aiohttp.ClientSession(trust_env=True, timeout=aiohttp.ClientTimeout(total=15)) as s:
            async with s.post(endpoint, headers=headers, ssl=ctx, allow_redirects=False) as r:
                if r.status >= 300:
                    logging.warning("comfy_mobile: push refused %s %s", r.status, (await r.text())[:200])
                return r.status
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
        logging.warning("comfy_mobile: push failed: %s", e)
        return 0


async def send_all():
    for endpoint in _load(PHONES, []):
        if await _send(endpoint) in (404, 410):  # 手机那边已经关掉了
            _save(PHONES, [x for x in _load(PHONES, []) if x != endpoint])


# ---------- 等手机提交的图全部出完 ----------

seen = 0.0


def _worked(history):
    return (history.get("status") or {}).get("status_str") == "success"


async def _watch():
    q = PromptServer.instance.prompt_queue
    waiting, good, ended = set(), 0, 0.0
    while True:
        await asyncio.sleep(1)
        try:
            running, queued = q.get_current_queue_volatile()
            alive = {x[1] for x in [*running, *queued] if str(x[3].get("client_id", "")).startswith("mobile-")}
            for done in waiting - alive:
                good += _worked(q.get_history(prompt_id=done).get(done, {}))
                ended = time.monotonic()
            waiting = alive
            # 几张一起出的只在最后发一次；停掉的和没出成的不发
            if good and not waiting and time.monotonic() - ended >= WAIT:
                good = 0
                if seen < ended - 2:
                    await send_all()
        except Exception as e:  # 通知出问题不能影响出图
            logging.warning("comfy_mobile: notification loop: %s", e)


async def start(app):
    app["comfy_mobile_push"] = asyncio.create_task(_watch())


# ---------- 给网页用的接口 ----------

async def key(request):
    return web.json_response({"key": public_key()})


async def _endpoint(request):
    try:
        endpoint = (await request.json())["endpoint"]
    except (ValueError, KeyError, TypeError):
        raise web.HTTPBadRequest()
    if not allowed(endpoint):
        raise web.HTTPBadRequest()
    return endpoint


async def on(request):
    """记下这台手机，马上试发一条。"""
    endpoint = await _endpoint(request)
    status = await _send(endpoint)
    if 200 <= status < 300:
        _save(PHONES, [*[x for x in _load(PHONES, []) if x != endpoint], endpoint][-5:])
    return web.json_response({"status": status})


async def off(request):
    endpoint = await _endpoint(request)
    _save(PHONES, [x for x in _load(PHONES, []) if x != endpoint])
    return web.json_response({})


async def looking(request):
    """手机正开着这个页面，已经看到出好了。"""
    global seen
    seen = time.monotonic()
    return web.json_response({})
