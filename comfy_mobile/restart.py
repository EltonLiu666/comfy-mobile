"""手机上点“重启”。ComfyUI 带着 75 退出，Start_ComfyUI.bat 看到 75 就再启动一次。"""
import asyncio
import logging
import os
import sys
import threading

from aiohttp import web

CODE = 75
READY = os.environ.get("COMFY_MOBILE_RESTART") == "1"  # 新版启动脚本才会设这个


def _leave():
    # 正常收尾最多等 8 秒，卡住就直接退
    timer = threading.Timer(8, os._exit, (CODE,))
    timer.daemon = True
    timer.start()
    sys.exit(CODE)


async def restart(request):
    if request.content_type != "application/json":  # 免得别的网页偷偷让浏览器来点
        raise web.HTTPUnsupportedMediaType()
    if READY:
        logging.info("comfy_mobile: restarting from the phone")
        asyncio.get_running_loop().call_later(0.5, _leave)
    return web.json_response({"ok": READY})
