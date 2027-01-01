"""测试共用的东西：假的 ComfyUI、手机大小的浏览器。"""
import json
import os
import sys
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

from fake_comfyui import FakeComfyUI

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
# GitHub 仓库里扩展在 comfy_mobile 文件夹；电脑上的本地仓库，扩展就是 tests 的上一层
EXTENSION = ROOT / "comfy_mobile" if (ROOT / "comfy_mobile").is_dir() else ROOT


@pytest.fixture(scope="session")
def extension():
    return EXTENSION


@pytest.fixture(scope="session")
def repository():
    """完整的 GitHub 仓库才有安装脚本，电脑上的本地仓库里没有，相关的测试就跳过。"""
    if not (ROOT / "install.bat").is_file():
        pytest.skip("这里没有安装脚本")
    return ROOT


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as p:
        options = {"channel": "msedge"} if sys.platform == "win32" else {}
        b = p.chromium.launch(**options)
        yield b
        b.close()


@pytest.fixture
def server():
    s = FakeComfyUI(EXTENSION / "web")
    yield s
    s.close()


class Phone:
    """一台打开了出图页的手机。"""

    def __init__(self, browser, server, storage, script=""):
        self.server = server
        self.context = browser.new_context(viewport={"width": 393, "height": 852}, has_touch=True, is_mobile=True,
                                           service_workers="block")
        self.page = self.context.new_page()
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.set_default_timeout(8000)
        values = json.dumps({k: json.dumps(v) for k, v in storage.items()})
        # 刷新页面时不能盖掉刚存的东西，所以只在第一次写
        self.page.add_init_script(
            f"if (!localStorage.ready) {{ Object.assign(localStorage, {values}); localStorage.ready = 1; }}")
        if script:
            self.page.add_init_script(script)
        self.open()

    def open(self):
        self.page.goto(self.server.url + "/m/index.html")
        self.page.wait_for_selector("#go:enabled")
        self.page.wait_for_function("document.querySelector('#lora').options.length > 1")

    def params(self):
        return self.page.evaluate("JSON.parse(localStorage.params)")

    def turn_on_everything(self):
        self.page.click("#settingsOpen")
        self.page.click("#featuresAll")
        self.page.click("#settingsClose")

    def draw(self):
        """点“出图”，等电脑收到，返回收到的工作流，再让它出完。"""
        before = len(self.server.prompts)
        self.page.click("#go")
        self.wait(lambda: len(self.server.prompts) > before)
        graph = self.server.prompts[-1]["prompt"]
        self.server.finish_all()
        self.page.wait_for_selector("#go:enabled")
        self.page.wait_for_function("JSON.parse(localStorage.jobs || '{\"jobs\":[]}').jobs.length === 0")
        return graph

    def wait(self, ready, seconds=5):
        for _ in range(int(seconds * 20)):
            if ready():
                return
            self.page.wait_for_timeout(50)
        raise AssertionError("等太久了")

    def come_back(self):
        """锁屏之后重新打开。"""
        self.page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")

    def drag(self, selector, dx):
        box = self.page.locator(selector).bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        touch = self.context.new_cdp_session(self.page)
        send = lambda kind, points: touch.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})
        send("touchStart", [{"x": x, "y": y}])
        for i in range(1, 11):
            send("touchMove", [{"x": x + dx * i / 10, "y": y}])
        send("touchEnd", [])
        self.page.wait_for_timeout(250)

    def open_first_image(self):
        self.page.click("[data-view=shots]")
        self.page.locator("#strip button").first.click()
        self.page.click("#frame")
        self.page.wait_for_function("document.querySelector('#big').naturalWidth > 0")


@pytest.fixture
def open_phone(browser, server):
    phones = []

    def make(everything=True, script="", **storage):
        phone = Phone(browser, server, {"params": {}, **storage}, script)
        phones.append(phone)
        if everything:
            phone.turn_on_everything()
        return phone

    yield make
    errors = [e for p in phones for e in p.errors]
    for p in phones:
        p.context.close()
    assert not errors, f"页面报错：{errors}"
