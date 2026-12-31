"""电脑上启动后，自动打开的是手机出图页，不是 ComfyUI 的空白画布。

只管用 start_comfyui.bat 启动的；自己手动启动 ComfyUI 的，还是照原来的样子。
开机自启和手机上点重启时带了 --disable-auto-launch，本来就不弹，这里也不弹。
"""
import asyncio
import logging
import os
import webbrowser

from comfy.cli_args import args

_mine = args.auto_launch and os.environ.get("COMFY_MOBILE_RESTART") == "1"
if _mine:
    args.auto_launch = False  # ComfyUI 在加载完扩展之后才看这个，所以关得掉


def _address():
    host = args.listen.split(",")[0].strip()
    return "127.0.0.1" if host in ("0.0.0.0", "::", "") else host


async def _open():
    host = _address()
    for _ in range(120):  # 等它真的能连上再打开，免得看到一个打不开的网页
        try:
            _, writer = await asyncio.open_connection(host, args.port)
            writer.close()
            break
        except OSError:
            await asyncio.sleep(0.5)
    else:
        return
    scheme = "https" if args.tls_keyfile and args.tls_certfile else "http"
    url = f"{scheme}://{f'[{host}]' if ':' in host else host}:{args.port}/m"
    try:
        await asyncio.to_thread(webbrowser.open, url)
    except Exception as e:
        logging.warning("comfy_mobile: could not open the browser: %s", e)


async def start(app):
    if _mine:
        app["comfy_mobile_launch"] = asyncio.create_task(_open())
