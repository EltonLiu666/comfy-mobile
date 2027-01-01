"""手机出图页：在 ComfyUI 上多开一个 /m 页面，不影响原来的界面。"""
import asyncio
import io
import json
import mimetypes
import os
import zipfile

from aiohttp import web
from PIL import Image

import folder_paths
from server import PromptServer

from . import https, launch, polish, push, restart, trash, update

NODE_CLASS_MAPPINGS = {}
WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
OUT = "mobile"  # 图片存到 output/mobile

# 有些 Windows 会把 .js 认成纯文本，浏览器就不肯运行
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")

_cache = {}


def _read_params(path, mtime):
    """读出图片里保存的参数，供“再用这套参数”使用。"""
    hit = _cache.get(path)
    if hit and hit[0] == mtime:
        return hit[1]
    params = None
    try:
        with Image.open(path) as im:
            raw = im.info.get("mobile")
            params = json.loads(raw) if raw else None
    except Exception:
        pass
    _cache[path] = (mtime, params)
    return params


async def home(request):
    raise web.HTTPFound("/m/index.html")


async def ca(request):
    """给 iPhone 安装的证书，只含公开部分。"""
    path = os.path.join(https.HERE, "ca.crt")
    if not os.path.isfile(path):
        raise web.HTTPNotFound()
    return web.FileResponse(path, headers={"Content-Type": "application/x-x509-ca-cert"})


async def images(request):
    """output/mobile 里最近的图片，新的在前。"""
    folder = os.path.join(folder_paths.get_output_directory(), OUT)
    found = []
    if os.path.isdir(folder):
        with os.scandir(folder) as it:
            for e in it:
                if e.is_file() and e.name.lower().endswith(".png"):
                    found.append((e.stat().st_mtime, e.name, e.path))
    found.sort(reverse=True)
    return web.json_response(
        [{"name": n, "params": _read_params(p, t)} for t, n, p in found[:400]]
    )


def _thumb(path, saved):
    os.makedirs(os.path.dirname(saved), exist_ok=True)
    with Image.open(path) as im:
        im = im.convert("RGB")
        im.thumbnail((360, 526), Image.LANCZOS, reducing_gap=2.0)
        half = f"{saved}.{os.getpid()}.{id(im)}.part"
        im.save(half, "WEBP", quality=78)
    os.replace(half, saved)


_thumbs = asyncio.Semaphore(3)


async def thumb(request):
    """小缩略图，一张十几 KB。放在临时文件夹，ComfyUI 每次启动会自己清掉。"""
    name = os.path.basename(request.query.get("name", ""))
    path = os.path.join(folder_paths.get_output_directory(), OUT, name)
    if not name.lower().endswith(".png") or not os.path.isfile(path):
        raise web.HTTPNotFound()
    saved = os.path.join(folder_paths.get_temp_directory(), "mobile_thumbs", f"{name}.{os.stat(path).st_mtime_ns}.webp")
    if not os.path.isfile(saved):
        async with _thumbs:
            if not os.path.isfile(saved):
                await asyncio.to_thread(_thumb, path, saved)
    return web.FileResponse(saved, headers={"Content-Type": "image/webp", "Cache-Control": "private, max-age=86400"})


def _zip(paths):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:  # png 已经压过了
        for p in paths:
            z.write(p, os.path.basename(p))
    return buf.getvalue()


async def bundle(request):
    """把选中的几张打成一个压缩包，只认 output/mobile 里真有的 png。"""
    folder = os.path.join(folder_paths.get_output_directory(), OUT)
    have = set(os.listdir(folder)) if os.path.isdir(folder) else set()
    names = [n for n in request.query.get("names", "").split(",") if n in have and n.lower().endswith(".png")]
    if not names:
        raise web.HTTPNotFound()
    data = await asyncio.to_thread(_zip, [os.path.join(folder, n) for n in names[:60]])
    return web.Response(body=data, headers={
        "Content-Type": "application/zip",
        "Content-Disposition": f'attachment; filename="comfy_{len(names)}.zip"',
    })


async def remove(request):
    """电脑上也删：只认 output/mobile 里的 png，放进回收站。"""
    if request.content_type != "application/json":  # 免得别的网页偷偷让浏览器来删
        raise web.HTTPUnsupportedMediaType()
    try:
        shots = (await request.json())["shots"][:500]
        good = all(isinstance(s["name"], str) and s["name"] == os.path.basename(s["name"].replace("\\", "/"))
                   and ":" not in s["name"] and s["name"].lower().endswith(".png") for s in shots)
    except (ValueError, KeyError, TypeError, AttributeError):
        raise web.HTTPBadRequest()
    if not good:
        raise web.HTTPBadRequest()
    folder = os.path.join(folder_paths.get_output_directory(), OUT)
    return web.json_response(await trash.remove(shots, folder, _read_params))


async def alive(request):
    """手机问“还在不在”：从它的那条连接回一句。手机没收到，就知道要重新连。"""
    client = request.query.get("client", "")
    if not client.startswith("mobile-"):
        raise web.HTTPBadRequest()
    await PromptServer.instance.send("mobile_alive", {}, client)
    return web.json_response({"ok": True})


async def notes(request):
    """每个 LoRA 旁边同名的 .txt。"""
    result = {}
    for name in folder_paths.get_filename_list("loras"):
        path = folder_paths.get_full_path("loras", name)
        txt = os.path.splitext(path)[0] + ".txt" if path else None
        if not txt or not os.path.isfile(txt) or os.path.getsize(txt) > 20000:
            continue
        with open(txt, "rb") as f:
            raw = f.read()
        for enc in ("utf-8-sig", "gb18030"):
            try:
                result[name] = raw.decode(enc)
                break
            except UnicodeDecodeError:
                pass
    return web.json_response(result)


async def tell_pages(news):
    """有新版了，告诉所有开着的出图页面。ComfyUI 自己的界面不认识这个，不发给它。"""
    for client in [c for c in PromptServer.instance.sockets if c.startswith("mobile-")]:
        await PromptServer.instance.send("mobile_update", news, client)


app = PromptServer.instance.app
app.on_startup.append(https.start)
app.on_startup.append(push.start)
app.on_startup.append(launch.start)
app.on_startup.append(update.start)
update.tell = tell_pages
app.router.add_get("/m", home)
app.router.add_get("/m/", home)
app.router.add_get("/m/api/images", images)
app.router.add_get("/m/api/thumb", thumb)
app.router.add_get("/m/api/zip", bundle)
app.router.add_get("/m/api/notes", notes)
app.router.add_get("/m/api/alive", alive)
app.router.add_get("/m/ca.crt", ca)
app.router.add_post("/m/api/restart", restart.restart)
app.router.add_get("/m/api/version", update.version)
app.router.add_post("/m/api/update/check", update.check)
app.router.add_post("/m/api/update/install", update.install)
app.router.add_post("/m/api/remove", remove)
app.router.add_post("/m/api/polish", polish.polish)
app.router.add_get("/m/api/push/key", push.key)
app.router.add_post("/m/api/push/on", push.on)
app.router.add_post("/m/api/push/off", push.off)
app.router.add_post("/m/api/push/looking", push.looking)
app.router.add_static("/m", WEB)
