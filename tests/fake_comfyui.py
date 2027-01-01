"""假的 ComfyUI：只有手机页会用到的几个接口，不需要显卡和模型，也不会真的画图。"""
import asyncio
import json
import struct
import threading
import zlib
from itertools import count

from aiohttp import web

CHECKPOINT = "test_checkpoint.safetensors"
ALPHA, BRAVO, CHARLIE = "alpha_v1.safetensors", "bravo_v1.safetensors", "charlie_v1.safetensors"
NOTES = {
    ALPHA: "[校服]\n触发词：alpha\n特征词：1girl, black hair, school uniform\n强度：0.8\n"
           "[便服]\n触发词：alpha\n特征词：1girl, black hair, white shirt\n强度：0.7\n不要：school uniform\n",
    BRAVO: "[原装]\n触发词：bravo\n特征词：1girl, blue eyes, goggles\n强度：0.9\n"
           "[换装]\n触发词：bravo\n特征词：1girl, blue eyes\n强度：0.6\n不要：goggles\n",
    CHARLIE: "触发词：charlie\n特征词：1boy, tall\n强度：0.8\n",
}


def png(width, height, prompt=None):
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    note = chunk(b"tEXt", b"prompt\0" + json.dumps(prompt).encode()) if prompt else b""
    rows = (b"\0" + b"\x78\x82\xbe" * width) * height
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + note
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


class FakeComfyUI:
    def __init__(self, folder):
        self.prompts = []       # 收到的 /prompt，原样留着
        self.images = []        # 手机上“最近的图片”
        self.running, self.pending = [], []   # 每项是 (编号, 谁提交的)
        self.stopped = []       # 被停掉的编号
        self.pushes = []        # 手机交来的通知设置
        self.push_works = True
        self.connections = 0    # 手机一共连过几次
        self.refuse = False     # 连接都不理，像电脑关机
        self.deaf = False       # 连接请求收下了，但一直不回应
        self.old = False        # 扩展是旧版，没有“还在不在”的接口
        self._sockets, self._ids, self._extra = [], count(1), {}
        self._picture = png(832, 1216)
        self._loop = asyncio.new_event_loop()
        threading.Thread(target=self._loop.run_forever, daemon=True).start()
        self._call(self._start(folder))

    def _call(self, work):
        return asyncio.run_coroutine_threadsafe(work, self._loop).result(10)

    async def _start(self, folder):
        app = web.Application()
        get, post = app.router.add_get, app.router.add_post

        def answer(make):
            async def handler(request):
                return web.json_response(make())
            return handler
        get("/ws", self._socket)
        get("/m/api/images", answer(lambda: self.images))
        get("/m/api/alive", self._alive)
        get("/m/api/notes", answer(lambda: NOTES))
        get("/m/api/thumb", self._image)
        get("/view", self._image)
        get("/object_info/{node}", self._options)
        get("/view_metadata/loras", answer(lambda: {}))
        get("/queue", answer(lambda: {"queue_running": [self._entry(i, w) for i, w in self.running],
                                       # 真的 ComfyUI 也不保证顺序，要靠编号排
                                           "queue_pending": [self._entry(i, w) for i, w in reversed(self.pending)]}))
        get("/history/{id}", answer(lambda: {}))
        post("/m/api/push/{what}", self._push)
        post("/prompt", self._submit)
        post("/queue", self._delete)
        post("/interrupt", self._interrupt)
        app.router.add_static("/m", folder)
        self._runner = web.AppRunner(app)
        await self._runner.setup()
        site = web.TCPSite(self._runner, "127.0.0.1", 0)
        await site.start()
        self.url = f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}"

    def close(self):
        self.deaf = False
        async def stop():
            for s in list(self._sockets):
                await s.close()
            await self._runner.cleanup()
        self._call(stop())
        self._loop.call_soon_threadsafe(self._loop.stop)

    # ---------- 接口 ----------

    async def _socket(self, request):
        self.connections += 1
        if self.refuse:
            raise web.HTTPServiceUnavailable()
        while self.deaf:
            await asyncio.sleep(0.05)
        s = web.WebSocketResponse()
        await s.prepare(request)
        self._sockets.append(s)
        await self._status()
        async for _ in s:
            pass
        if s in self._sockets:
            self._sockets.remove(s)
        return s

    async def _alive(self, request):
        if self.old:
            raise web.HTTPNotFound()
        if self.refuse:
            request.transport.close()   # 像断网一样，什么都不回
        await self._send("mobile_alive", {})
        return web.json_response({"ok": True})

    async def _image(self, request):
        return web.Response(body=self._picture, content_type="image/png")

    async def _options(self, request):
        node = request.match_info["node"]
        key, names = ("ckpt_name", [CHECKPOINT]) if "Checkpoint" in node else ("lora_name", [ALPHA, BRAVO, CHARLIE])
        return web.json_response({node: {"input": {"required": {key: [names]}}}})

    async def _submit(self, request):
        body = await request.json()
        self.prompts.append(body)
        i = f"job{next(self._ids)}"
        self._extra[i] = body["extra_data"]
        self._add(i, body["client_id"])
        await self._status()
        return web.json_response({"prompt_id": i})

    async def _push(self, request):
        if not self.push_works:
            raise web.HTTPInternalServerError()
        self.pushes.append((request.match_info["what"], await request.json()))
        return web.json_response({"status": 201})

    async def _delete(self, request):
        body = await request.json()
        if body.get("clear"):
            self.stopped += [i for i, _ in self.pending]
            self.pending.clear()
        gone = [x for x in self.pending if x[0] in body.get("delete", [])]
        self.stopped += [i for i, _ in gone]
        self.pending = [x for x in self.pending if x not in gone]
        await self._status()
        return web.Response()

    async def _interrupt(self, request):
        want = (await request.json()).get("prompt_id")
        for x in list(self.running):
            if want in (None, x[0]):
                self.stopped.append(x[0])
                await self._leave(x, "execution_interrupted")
        return web.Response()

    # ---------- 队列 ----------

    def _entry(self, i, who):
        return [int(i.strip("abcdefghijklmnopqrstuvwxyz")), i, {}, {"client_id": who, "create_time": 1798700000000, **self._extra.get(i, {})}]

    def _add(self, i, who):
        (self.pending if self.running else self.running).append((i, who))

    async def _send(self, kind, data):
        for s in list(self._sockets):
            await s.send_json({"type": kind, "data": data})

    async def _status(self):
        await self._send("status", {"status": {"exec_info": {"queue_remaining": len(self.running) + len(self.pending)}}})

    async def _leave(self, x, kind):
        self.running.remove(x)
        if self.pending:
            self.running.append(self.pending.pop(0))
        await self._send(kind, {"prompt_id": x[0]})
        await self._status()

    # ---------- 给测试用 ----------

    def say(self, kind, data):
        """电脑主动告诉页面一件事。"""
        self._call(self._send(kind, data))

    def add_other_phone_jobs(self, n):
        """另一台手机一次提交了 n 张。"""
        async def add():
            for k in range(n):
                i = f"other{next(self._ids)}"
                self._extra[i] = {"mobile_task": {"title": f"other · {k + 1}/{n}", "detail": ""}}
                self._add(i, "mobile-other")
            await self._status()
        self._call(add())

    def save_picture(self, prompt):
        """电脑上的图换成这一张，里面存着工作流。"""
        self._picture = png(832, 1216, prompt)

    def add_desktop_job(self):
        """电脑网页上提交了一个任务。"""
        async def add():
            i = f"desktop{next(self._ids)}"
            self._add(i, "desktop")
            await self._status()
            return i
        return self._call(add())

    def forget_phone(self):
        """连接还开着，但电脑已经忘了它，不再发消息。真的 ComfyUI 清理旧连接时会这样。"""
        self._loop.call_soon_threadsafe(self._sockets.clear)

    def cut(self):
        """断开所有连接。"""
        async def close():
            for s in list(self._sockets):
                await s.close()
        self._call(close())

    def finish_all(self):
        async def finish():
            while self.running:
                await self._leave(self.running[0], "execution_success")
        self._call(finish())
