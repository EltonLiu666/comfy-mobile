"""给手机多开一个 https 入口（8443），原样转给 ComfyUI。没有证书就不开。"""
import asyncio
import logging
import os
import ssl

from comfy.cli_args import args

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "https")
PORT = 8443


async def _pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except (OSError, ssl.SSLError):
        pass
    finally:
        writer.close()


async def _handle(reader, writer):
    try:
        up_reader, up_writer = await asyncio.open_connection("127.0.0.1", args.port)
    except OSError:
        writer.close()
        return
    await asyncio.gather(_pipe(reader, up_writer), _pipe(up_reader, writer))


async def start(app):
    cert, key = os.path.join(HERE, "cert.pem"), os.path.join(HERE, "key.pem")
    if not (os.path.isfile(cert) and os.path.isfile(key)):
        return
    try:
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.load_cert_chain(cert, key)
        app["comfy_mobile_https"] = await asyncio.start_server(_handle, "0.0.0.0", PORT, ssl=ctx)
        logging.info("comfy_mobile: https entry is open on port %s", PORT)
    except Exception as e:  # 入口开不了也不能影响 ComfyUI 启动
        logging.warning("comfy_mobile: https entry failed to open: %s", e)
