"""给手机发通知：出完一张、全部出完、没出成等等，每台手机要哪些由它自己选。

内容用手机给的钥匙加密过，苹果只负责转送，看不到写了什么。图和提示词从来不发。
电脑要能上网才发得出去。
"""
import asyncio
import base64
import hashlib
import hmac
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
STARTED = 20  # ComfyUI 启动后等几秒再说“可以用了”，页面已经连上的就不发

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


# ---------- 加密通知内容（RFC 8291，aes128gcm） ----------

def _sbox():
    box, p, q = [0] * 256, 1, 1
    while True:
        p ^= (p << 1 & 0xff) ^ (0x1b if p & 0x80 else 0)
        q ^= q << 1
        q ^= q << 2
        q ^= q << 4
        q &= 0xff
        q ^= 0x09 if q & 0x80 else 0
        turn = lambda n: (q << n | q >> (8 - n)) & 0xff
        box[p] = q ^ turn(1) ^ turn(2) ^ turn(3) ^ turn(4) ^ 0x63
        if p == 1:
            box[0] = 0x63
            return box


SBOX = _sbox()
_double = lambda v: (v << 1 & 0xff) ^ (0x1b if v & 0x80 else 0)


def _round_keys(key):
    words, step = [list(key[i:i + 4]) for i in range(0, 16, 4)], 1
    for i in range(4, 44):
        w = words[i - 1]
        if i % 4 == 0:
            w = [SBOX[b] for b in w[1:] + w[:1]]
            w[0] ^= step
            step = _double(step)
        words.append([a ^ b for a, b in zip(words[i - 4], w)])
    return [sum(words[i:i + 4], []) for i in range(0, 44, 4)]


def _aes(keys, block):
    s = [a ^ b for a, b in zip(block, keys[0])]
    for n in range(1, 11):
        s = [SBOX[s[(i + 4 * (i % 4)) % 16]] for i in range(16)]
        if n < 10:
            mixed = []
            for c in range(0, 16, 4):
                col, whole = s[c:c + 4], s[c] ^ s[c + 1] ^ s[c + 2] ^ s[c + 3]
                mixed += [col[i] ^ whole ^ _double(col[i] ^ col[(i + 1) % 4]) for i in range(4)]
            s = mixed
        s = [a ^ b for a, b in zip(s, keys[n])]
    return bytes(s)


def _gcm(key, nonce, text):
    """AES-128-GCM，只用来加密很短的通知。"""
    keys = _round_keys(key)
    h = int.from_bytes(_aes(keys, bytes(16)), "big")
    pad = lambda n: _aes(keys, nonce + n.to_bytes(4, "big"))
    out = b"".join(bytes(a ^ b for a, b in zip(text[i:i + 16], pad(i // 16 + 2))) for i in range(0, len(text), 16))
    tag = 0
    for block in [*(out[i:i + 16].ljust(16, b"\0") for i in range(0, len(out), 16)), (len(out) * 8).to_bytes(16, "big")]:
        x, v, tag = tag ^ int.from_bytes(block, "big"), h, 0
        for bit in range(127, -1, -1):
            if x >> bit & 1:
                tag ^= v
            v = v >> 1 ^ (0xe1 << 120 if v & 1 else 0)
    return out + bytes(a ^ b for a, b in zip(tag.to_bytes(16, "big"), pad(1)))


def _unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _point(raw):
    """手机给的公钥，要真的在曲线上才认。"""
    x, y = int.from_bytes(raw[1:33], "big"), int.from_bytes(raw[33:], "big")
    b = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b
    if len(raw) != 65 or raw[0] != 4 or max(x, y) >= P or (y * y - x * x * x + 3 * x - b) % P:
        raise ValueError("bad key")
    return x, y


def encrypt(text, p256dh, auth, private=None, salt=None):
    """private 和 salt 每次都随机，只有测试时才指定。"""
    theirs, private, salt = _unb64(p256dh), private or secrets.randbelow(N - 1) + 1, salt or secrets.token_bytes(16)
    x, y = _mul(private, G)
    mine = b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big")
    mac = lambda key, data: hmac.new(key, data, hashlib.sha256).digest()
    shared = mac(_unb64(auth), _mul(private, _point(theirs))[0].to_bytes(32, "big"))
    root = mac(salt, mac(shared, b"WebPush: info\0" + theirs + mine + b"\1"))
    key, nonce = mac(root, b"Content-Encoding: aes128gcm\0\1")[:16], mac(root, b"Content-Encoding: nonce\0\1")[:12]
    return salt + (4096).to_bytes(4, "big") + bytes([65]) + mine + _gcm(key, nonce, text + b"\2")


# ---------- 发送 ----------

def allowed(endpoint):
    """只往苹果的推送地址发，免得被人拿来访问别的网址。"""
    try:
        site = urlsplit(endpoint)
        return site.scheme == "https" and site.port in (None, 443) and (site.hostname or "").endswith(".push.apple.com")
    except (ValueError, AttributeError, TypeError):
        return False


async def _send(endpoint, body=b""):
    headers = {"Authorization": f"vapid t={token(endpoint)}, k={public_key()}", "TTL": "3600", "Urgency": "high"}
    if body:
        headers |= {"Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream"}
    ctx = ssl.create_default_context(cafile=certifi.where())
    try:
        async with aiohttp.ClientSession(trust_env=True, timeout=aiohttp.ClientTimeout(total=15)) as s:
            async with s.post(endpoint, data=body, headers=headers, ssl=ctx, allow_redirects=False) as r:
                if r.status >= 300:
                    logging.warning("comfy_mobile: push refused %s %s", r.status, (await r.text())[:200])
                return r.status
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
        logging.warning("comfy_mobile: push failed: %s", e)
        return 0


# 手机没选过时用这些。mode：each 每张都发，all 全部画完发一次，none 不发
DEFAULT = {"mode": "each", "failed": True, "others": False, "started": False, "names": False}


def phones():
    """以前只存了地址，没有钥匙，那种只能发空的，显示“作图完成”。"""
    return [x if isinstance(x, dict) else {"endpoint": x} for x in _load(PHONES, [])]


def _forget(endpoint):
    _save(PHONES, [x for x in phones() if x["endpoint"] != endpoint])


async def _tell(phone, title, body="", tag="done"):
    raw = b""
    if phone.get("p256dh"):
        text = json.dumps({"title": title, "body": body, "tag": tag}, ensure_ascii=False).encode()
        raw = await asyncio.to_thread(encrypt, text, phone["p256dh"], phone["auth"])
    status = await _send(phone["endpoint"], raw)
    if status in (404, 410):  # 手机那边已经关掉了
        _forget(phone["endpoint"])
    return status


# ---------- 盯着队列，看哪张出完了 ----------

def short(task):
    """任务编号只取前四位，跟任务列表里显示的一样。"""
    return "#" + task[:4].upper()


def _result(history):
    """返回 done、failed，或者空：自己停掉的、排队时就取消的，都不用说。"""
    status = history.get("status") or {}
    if status.get("status_str") == "success":
        return "done", ""
    for name, data in status.get("messages") or []:
        if name == "execution_error":
            text = f"{data.get('exception_type', '')} {data.get('exception_message', '')}"
            return "failed", "显存不够" if "outofmemory" in text.replace(" ", "").lower() else "打开页面看原因"
    return "", ""


class Watcher:
    """记住每台设备交了哪些任务。step 每秒叫一次，返回这一秒里新发生的事。"""

    def __init__(self):
        self.tasks, self.count = {}, {}

    def step(self, alive, history):
        """alive 是 {编号: extra_data}，包括正在跑的和排队的。"""
        events = []
        for task, extra in alive.items():
            if task not in self.tasks:
                info, client = extra.get("mobile_task") or {}, str(extra.get("client_id") or "")
                phone = client.startswith("mobile-")
                # 网页没刷新的，不知道是哪台手机，就当作每台手机自己的
                self.tasks[task] = {"task": task, "phone": phone, "device": str(info.get("device") or "") if phone else None,
                                    "label": str(info.get("label") or "")[:12], "name": str(info.get("name") or "")[:40]}
        gone = [t for t in self.tasks if t not in alive]
        for task in gone:
            info = self.tasks.pop(task)
            kind, why = _result(history(task))
            who = info["device"]
            self.count[who] = self.count.get(who, 0) + (kind == "done")
            last = not any(t["device"] == who for t in self.tasks.values())
            if kind or (last and self.count[who]):
                events.append({**info, "kind": kind, "why": why, "last": last, "count": self.count[who]})
            if last:
                del self.count[who]
        return events


def message(phone, e):
    """这件事要不要告诉这台手机，怎么说。返回 (标题, 内容, 标签)，不用说就返回空。"""
    want = {**DEFAULT, **(phone.get("want") or {})}
    if not phone.get("p256dh"):
        want = {**DEFAULT, "mode": "all", "failed": False}
    task, own = short(e["task"]), e["phone"] and (not e["device"] or phone.get("device", "") in ("", e["device"]))
    name = [e["name"]] if want["names"] and e["name"] else []
    if not own:  # 别处的不一张张说，全跑完说一次
        if not (want["others"] and e["last"] and e["count"]):
            return None
        return f"{'其他设备' if e['phone'] else '电脑上'}的任务跑完了", f"共 {e['count']} 个", "others"
    if e["kind"] == "failed" and want["failed"]:
        rest = [f"其他 {e['count']} 张画好了"] if e["last"] and e["count"] and want["mode"] != "none" else []
        return " ".join(["没出成", e["label"]]).strip(), " · ".join([*name, task, e["why"], *rest]), e["task"]
    if want["mode"] == "none" or not e["count"]:
        return None
    if want["mode"] == "all":
        return ("全部画好了", f"共 {e['count']} 张", e["task"]) if e["last"] else None
    if e["kind"] != "done":
        return None
    if e["last"] and e["count"] > 1:
        return f"全部画好了，共 {e['count']} 张", " · ".join([*name, task]), e["task"]
    return " ".join(["画好了", e["label"]]).strip(), " · ".join([*name, task]), e["task"]


seen = {}  # 每台手机上次说“正看着”的时间


def _looking(phone, since):
    return max(seen.get(phone.get("device", ""), 0), seen.get("", 0)) >= since


async def _watch():
    q, watcher, ready = PromptServer.instance.prompt_queue, Watcher(), []
    begun = time.monotonic()
    while True:
        await asyncio.sleep(1)
        try:
            now = time.monotonic()
            if begun and now - begun >= STARTED:
                for phone in phones():
                    if (phone.get("want") or {}).get("started") and not _looking(phone, begun):
                        await _tell(phone, "ComfyUI 启动好了", "可以出图了", "started")
                begun = 0
            running, queued = q.get_current_queue_volatile()
            alive = {x[1]: x[3] for x in [*running, *queued]}
            ready += [(now, e) for e in watcher.step(alive, lambda t: q.get_history(prompt_id=t).get(t, {}))]
            while ready and now - ready[0][0] >= WAIT:
                at, e = ready.pop(0)
                for phone in phones():
                    text = message(phone, e)
                    if text and not _looking(phone, at - 2):
                        await _tell(phone, *text)
        except Exception as e:  # 通知出问题不能影响出图
            logging.warning("comfy_mobile: notification loop: %s", e)


async def start(app):
    app["comfy_mobile_push"] = asyncio.create_task(_watch())


# ---------- 给网页用的接口 ----------

async def key(request):
    return web.json_response({"key": public_key()})


async def _read(request):
    try:
        body = await request.json()
        if not allowed(body["endpoint"]):
            raise ValueError
        return body
    except (ValueError, KeyError, TypeError):
        raise web.HTTPBadRequest()


def _phone(body):
    """只留认识的几项，免得存进奇怪的东西。"""
    phone = {"endpoint": body["endpoint"], "device": str(body.get("device") or "")[:40]}
    if body.get("p256dh"):
        try:
            _point(_unb64(body["p256dh"]))
            if len(_unb64(body["auth"])) != 16:
                raise ValueError
        except (ValueError, KeyError, TypeError, AttributeError):
            raise web.HTTPBadRequest()
        phone |= {"p256dh": body["p256dh"], "auth": body["auth"]}
    want = body.get("want") if isinstance(body.get("want"), dict) else {}
    phone["want"] = {k: type(v)(want.get(k, v)) for k, v in DEFAULT.items()}
    if phone["want"]["mode"] not in ("each", "all", "none"):
        phone["want"]["mode"] = DEFAULT["mode"]
    return phone


async def on(request):
    """记下这台手机和它的选择。第一次打开时马上试发一条。"""
    body = await _read(request)
    phone = _phone(body)
    status = 200 if body.get("quiet") else await _tell(phone, "通知开好了", "画好了会像这样告诉你", "test")
    if 200 <= status < 300:
        _save(PHONES, [*[x for x in phones() if x["endpoint"] != phone["endpoint"] and (not phone["device"] or x.get("device") != phone["device"])], phone][-5:])
    return web.json_response({"status": status})


async def off(request):
    _forget((await _read(request))["endpoint"])
    return web.json_response({})


async def looking(request):
    """手机正开着这个页面，已经看到了，不用再发。"""
    try:
        device = str((await request.json()).get("device") or "")[:40]
    except (ValueError, AttributeError):
        device = ""
    seen[device] = time.monotonic()
    return web.json_response({})
