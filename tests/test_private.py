"""私处修复：只在 NSFW 开关打开时使用新的修复方式。"""
import itertools

import pytest

from fake_comfyui import ALPHA, BRAVO, CHECKPOINT

OLD = {"size": "832x1216", "seed": 5, "ckpt": CHECKPOINT, "scene": "smile, street", "negative": "lowres, my own words",
       "lora": ALPHA, "character": "alpha, 1girl", "lora2": BRAVO, "character2": "bravo, 1girl", "side2": "right"}


@pytest.fixture
def workflow(open_phone):
    page = open_phone(everything=False).page

    def call(code, *args):
        return page.evaluate(f"async (args) => {{ const w = await import('/m/js/workflow.js'); return ({code})(w, ...args); }}", list(args))
    return call


def generate(workflow, box, params=OLD):
    return workflow("""(w, p, b) => {
      const original = JSON.stringify(p);
      const kinds = Object.keys(w.PRIVATE);
      return kinds.map((kind) => {
        const o = { ...b, kind: b.kind || kind };
        const g = w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', o, 7);
        return { kind: o.kind, g, area: w.fixArea(o), words: w.PRIVATE[kind].words, unchanged: JSON.stringify(p) === original };
      });
    }""", params, box)


def check(g):
    for node in g.values():
        for value in node["inputs"].values():
            if isinstance(value, list):
                assert value[0] in g


def test_private_repair_uses_larger_crop_and_mask(workflow):
    prompts = set()
    for who, power in itertools.product([-1, 0, 1], range(3)):
        box = {"x": 300, "y": 500, "w": 140, "h": 120, "width": 832, "height": 1216, "nsfw": True, "who": who, "power": power}
        for item in generate(workflow, box):
            g = item["g"]
            check(g)
            assert item["unchanged"]
            assert not [n for n in g.values() if "Lora" in n["class_type"]]
            crop = g["61"]["inputs"]
            assert (crop["width"], crop["height"]) == (360, 300)
            assert (g["62"]["inputs"]["width"], g["62"]["inputs"]["height"]) == (1088, 896)
            sampler = g["64"]["inputs"]
            assert sampler["denoise"] == [0.35, 0.55, 0.9][power]
            spread = [6, 6, 12][power]
            latent = g[sampler["latent_image"][0]]
            assert latent["class_type"] == "SetLatentNoiseMask"
            mask = g[latent["inputs"]["mask"][0]]
            assert mask["class_type"] == "MaskComposite"
            m = mask["inputs"]
            shape = g[m["source"][0]]["inputs"]
            rect = g[shape["mask"][0]]["inputs"]
            assert (crop["x"] + m["x"], crop["y"] + m["y"]) == (300 - spread, 500 - spread)
            assert (rect["width"], rect["height"]) == (140 + 2 * spread, 120 + 2 * spread)
            assert [shape[k] for k in ("left", "top", "right", "bottom")] == [spread] * 4
            assert g["69"]["inputs"]["mask"] == latent["inputs"]["mask"]
            words = g["3"]["inputs"]["text"].split(", ")
            assert set(item["words"]) <= set(words)
            assert "spread legs" not in words
            negative = g["4"]["inputs"]["text"].split(", ")
            assert {"censored", "mosaic", "mosaic censoring", "bar censor", "my own words"} <= set(negative)
            prompts.add(g["3"]["inputs"]["text"])
    # 四个部位各有不同的描述，选了角色时还会带上相关内容
    assert len(prompts) >= 4


@pytest.mark.parametrize("size", [(832, 1216), (1216, 832), (1165, 1702), (300, 280)])
def test_private_mask_stays_inside_the_picture(workflow, size):
    width, height = size
    boxes = [(0, 0, 64, 64), (width - 120, height - 100, 120, 100), (5, 7, 133, 91),
             (0, 0, width, height), (20, 30, min(500, width - 20), min(450, height - 30))]
    for x, y, w, h in boxes:
        box = {"x": x, "y": y, "w": w, "h": h, "width": width, "height": height, "nsfw": True, "who": -1, "power": 1}
        g = generate(workflow, box)[0]["g"]
        check(g)
        c = g["61"]["inputs"]
        assert all(isinstance(c[k], int) for k in ("x", "y", "width", "height"))
        assert 0 <= c["x"] <= x and 0 <= c["y"] <= y
        assert x + w <= c["x"] + c["width"] <= width
        assert y + h <= c["y"] + c["height"] <= height
        m = g["83"]["inputs"]
        rect, feather = g["81"]["inputs"], g["82"]["inputs"]
        mx, my = c["x"] + m["x"], c["y"] + m["y"]
        assert c["x"] <= mx <= x and c["y"] <= my <= y
        assert x + w <= mx + rect["width"] <= c["x"] + c["width"]
        assert y + h <= my + rect["height"] <= c["y"] + c["height"]
        assert all(isinstance(feather[k], int) and feather[k] >= 0 for k in ("left", "top", "right", "bottom"))
        if w < 100 and size == (1165, 1702):
            assert (c["width"], c["height"]) == (round(360 * 1165 / 832), round(300 * 1165 / 832))


def test_other_repairs_and_disabled_switch_stay_unchanged(workflow):
    box = {"x": 300, "y": 500, "w": 140, "h": 120, "width": 832, "height": 1216, "who": 0, "power": 1}
    cases = [{**box, "nsfw": False}]
    cases += [{**box, "kind": kind, "nsfw": enabled}
              for kind, enabled in itertools.product(["face", "hair", "hand", "body", "leg", "back"], [False, True])]
    for case in cases:
        for item in generate(workflow, case):
            g = item["g"]
            check(g)
            assert not [n for n in g.values() if n["class_type"] == "SetLatentNoiseMask"]
            assert g["64"]["inputs"]["denoise"] == 0.5
            assert (g["61"]["inputs"]["width"], g["61"]["inputs"]["height"]) == (182, 162)
            if case.get("kind", "face") != "back":
                assert [n["inputs"]["lora_name"] for n in g.values() if n["class_type"] == "LoraLoader"] == [ALPHA]


@pytest.mark.parametrize("power", [0, 1, 2])
def test_private_prompt_keeps_insertion_context(workflow, power):
    box = {"x": 240, "y": 1065, "w": 135, "h": 151, "width": 832, "height": 1216, "nsfw": True, "who": -1, "power": power}
    scene = "sex, vaginal, reverse upright straddle, sitting on lap, spread legs, from front"
    items = generate(workflow, box, {**OLD, "scene": scene, "lora2": "", "character2": ""})
    by = {item["kind"]: item["g"]["3"]["inputs"]["text"].split(", ") for item in items}
    for kind in ("penis", "pussy", "union"):
        words = by[kind]
        assert "close-up" not in words
        assert "testicles" not in words
        assert {"sex", "penetration", "vaginal", "penis in pussy", "reverse upright straddle", "sitting on lap"} <= set(words)
        assert items[[i["kind"] for i in items].index(kind)]["g"]["64"]["inputs"]["denoise"] == [0.35, 0.55, 0.9][power]
    assert "close-up" not in by["nipples"]

    plain = generate(workflow, box)
    for item in plain:
        words = item["g"]["3"]["inputs"]["text"].split(", ")
        assert "close-up" not in words
        assert "penis in pussy" not in words
        if item["kind"] in ("penis", "union"):
            assert "testicles" not in words


def test_logic_repair_graph(workflow):
    box = {"kind": "logic", "x": 240, "y": 1065, "w": 135, "h": 151, "width": 832, "height": 1216, "nsfw": True, "who": -1, "power": 1, "logicFrom": "private"}
    g = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                 {**OLD, "scene": "smile, street"}, box)
    check(g)
    assert not [n for n in g.values() if "Lora" in n["class_type"]]
    crop = g["61"]["inputs"]
    assert (crop["width"], crop["height"]) == (576, 576)
    assert crop["x"] <= box["x"] and crop["y"] <= box["y"]
    assert box["x"] + box["w"] <= crop["x"] + crop["width"]
    assert box["y"] + box["h"] <= crop["y"] + crop["height"]
    assert g["64"]["inputs"]["denoise"] == 0.45
    assert g["84"]["class_type"] == "SetLatentNoiseMask"
    feather = g["82"]["inputs"]
    assert feather["left"] == 48 and feather["top"] == 48 and feather["right"] == 48
    words = g["3"]["inputs"]["text"]
    assert "correct anatomy" in words and "anatomically correct" in words
    negative = g["4"]["inputs"]["text"].split(", ")
    assert {"extra penis", "disconnected", "bad anatomy", "censored", "mosaic"} <= set(negative)
    assert len(negative) == len(set(w.lower() for w in negative))

    private = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                       {**OLD, "scene": "smile, street"}, {**box, "logicFrom": "private"})
    assert private["3"]["inputs"]["text"] == g["3"]["inputs"]["text"]

    # 开关关闭，或上一次不是私处修复：用原图的正面和负面提示词，加上融合用的中性词
    missing = {k: v for k, v in box.items() if k != "logicFrom"}
    for case in ({**box, "nsfw": False, "logicFrom": "private"}, {**box, "logicFrom": "other"}, missing):
        other = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                         {**OLD, "scene": "smile, street"}, case)
        check(other)
        assert other["64"]["inputs"]["denoise"] == 0.45
        assert other["85"]["class_type"] == "SetLatentNoiseMask"
        # 通用模式的边长约为上次框长边的 1.6 倍，最少 384
        assert (other["61"]["inputs"]["width"], other["61"]["inputs"]["height"]) == (384, 384)
        words = other["3"]["inputs"]["text"].split(", ")
        assert "seamless blending" in words and "consistent lighting" in words
        assert "smile" in words and "street" in words
        assert "anatomically correct" not in words
        assert "extra penis" not in other["4"]["inputs"]["text"]
        assert not [n for n in other.values() if "Lora" in n["class_type"]]


def test_private_repair_without_tier_is_redraw(workflow):
    box = {"x": 300, "y": 500, "w": 140, "h": 120, "width": 832, "height": 1216, "nsfw": True, "who": -1}
    result = workflow("""(w, p, b) => {
      const make = (o) => {
        const g = w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', o, 7);
        g[70].inputs.filename_prefix = '';
        return g;
      };
      return Object.keys(w.PRIVATE).map((kind) => ({
        old: make({ ...b, kind }),
        bad: make({ ...b, kind, power: 9 }),
        redraw: make({ ...b, kind, power: 2 }),
        light: make({ ...b, kind, power: 0 }),
        standard: make({ ...b, kind, power: 1 }),
      }));
    }""", OLD, box)
    for item in result:
        assert item["old"] == item["redraw"] == item["bad"]
        assert item["redraw"]["64"]["inputs"]["denoise"] == 0.9
        redraw = item["redraw"]["3"]["inputs"]["text"].split(", ")
        assert "seamless blending" not in redraw
        light = item["light"]["3"]["inputs"]["text"].split(", ")
        standard = item["standard"]["3"]["inputs"]["text"].split(", ")
        assert set(redraw) <= set(light) and set(redraw) <= set(standard)
        assert "consistent skin tone" in light
        assert "correct anatomy" in standard

    # 逻辑重修不跟着私处修复的档位变
    logic = workflow("""(w, p, b) => [0, 1, 2].map((power) => {
      const g = w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', { ...b, kind: 'logic', power }, 7);
      return [g['64'].inputs.denoise, g['3'].inputs.text, g['4'].inputs.text, g['61'].inputs, g['82'].inputs];
    })""", OLD, box)
    assert logic[0] == logic[1] == logic[2]
    assert logic[0][0] == 0.45

PRIVATE_UI = '#facePrivate label:has([value=union])'


def enable(page):
    page.click("#settingsOpen")
    page.locator("#features label", has_text="启用NSFW").click()
    page.click("#settingsClose")


def tap(page):
    page.wait_for_timeout(200)
    stage = page.locator("#faceStage").bounding_box()
    page.mouse.click(stage["x"] + stage["width"] * 0.5, stage["y"] + stage["height"] * 0.5)


@pytest.mark.parametrize("everything", [False, True])
def test_nsfw_switch_is_off_by_default(open_phone, everything):
    phone = open_phone(everything=everything)
    page = phone.page
    page.click("#settingsOpen")
    switch = page.locator('#features input[value="nsfw"]')
    assert not switch.is_checked()
    page.click("#featuresAll")
    assert not switch.is_checked()
    page.locator("#features label", has_text="启用NSFW").click()
    assert switch.is_checked()
    page.click("#featuresAll")
    assert switch.is_checked()
    page.click("#settingsClose")


@pytest.mark.parametrize("enabled", [False, True])
@pytest.mark.parametrize("missing", [False, True])
def test_private_repair_panel(open_phone, server, enabled, missing):
    params = {**OLD, "lora": "missing_v1.safetensors" if missing else ALPHA}
    server.images.append({"name": "old.png", "params": params})
    phone = open_phone()
    page = phone.page
    if enabled:
        enable(page)
    phone.open_first_image()
    page.click("#face")
    if enabled:
        page.click(PRIVATE_UI)
    tap(page)

    if not enabled:
        assert page.is_hidden("#facePrivate")
        assert page.is_visible("#facePower")
        page.click("#faceFixGo")
        if missing:
            phone.wait(lambda: "找不到" in page.locator("#faceText").inner_text())
            assert not server.prompts
        else:
            phone.wait(lambda: server.prompts)
            g = server.prompts[-1]["prompt"]
            assert g["64"]["inputs"]["denoise"] == 0.5
            assert not [n for n in g.values() if n["class_type"] == "SetLatentNoiseMask"]
        return

    assert page.is_visible("#facePower")
    assert page.locator('#faceWho input[value="-1"]').is_checked()
    assert page.locator('#facePower input[value="1"]').is_checked()
    # 私处修复和常规修复各自记住自己的档位
    page.locator("#facePower label", has_text="重画").click()
    page.click('#faceWhat label:has([value=face])')
    assert page.locator('#facePower input[value="1"]').is_checked()
    page.click(PRIVATE_UI)
    assert page.locator('#facePower input[value="2"]').is_checked()
    # 选了角色也不加载 LoRA
    page.locator("#faceWho label").nth(1).click()
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    g = server.prompts[-1]["prompt"]
    assert g["64"]["inputs"]["denoise"] == 0.9
    assert g["84"]["class_type"] == "SetLatentNoiseMask"
    assert not [n for n in g.values() if "Lora" in n["class_type"]]


@pytest.mark.parametrize("label,denoise", [(None, 0.55), ("轻修", 0.35), ("标准", 0.55), ("重画", 0.9)])
def test_private_tier_selected_in_panel(open_phone, server, label, denoise):
    server.images.append({"name": "old.png", "params": OLD})
    phone = open_phone()
    page = phone.page
    enable(page)
    phone.open_first_image()
    page.click("#reuse")
    phone.open_first_image()
    page.click("#face")
    page.click(PRIVATE_UI)
    assert [s.strip() for s in page.locator("#facePower label").all_inner_texts()] == ["轻修", "标准", "重画"]
    assert page.locator('#facePower input[value="1"]').is_checked()
    tap(page)
    if label:
        page.locator("#facePower label", has_text=label).click()
    assert f"强度 {denoise}" in page.locator("#faceText").inner_text()
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    g = server.prompts[-1]["prompt"]
    assert g["64"]["inputs"]["denoise"] == denoise
    assert g["82"]["inputs"]["left"] == (12 if denoise == 0.9 else 6)


BOX = {"x": 300, "y": 500, "w": 140, "h": 120, "width": 832, "height": 1216, "who": 0, "power": 1}


def test_previous_box_recognizes_private_repair(workflow):
    found = workflow("""(w, p, b) => {
      const make = (o) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', { ...b, ...o }, 7);
      return {
        face: w.previousBox(make({ kind: 'face' })),
        light: w.previousBox(make({ kind: 'union', nsfw: true, power: 0 })),
        redraw: w.previousBox(make({ kind: 'union', nsfw: true, power: 2 })),
        edge: w.previousBox(make({ kind: 'union', nsfw: true, x: 0, y: 0 })),
        logic: w.previousBox(make({ kind: 'logic', nsfw: true, logicFrom: 'private' })),
        generic: w.previousBox(make({ kind: 'logic', nsfw: true })),
        whole: w.previousBox({}),
      };
    }""", OLD, BOX)
    base = {"x": 300, "y": 500, "w": 140, "h": 120}
    assert found["face"] == base
    assert found["generic"] == base
    assert found["light"] == {**base, "private": True}
    assert found["redraw"] == {**base, "private": True}
    assert found["edge"] == {"x": 0, "y": 0, "w": 140, "h": 120, "private": True}
    assert found["logic"]["private"] is True
    assert (found["logic"]["w"], found["logic"]["h"]) == (576, 576)
    assert found["whole"] is None


@pytest.mark.parametrize("enabled,kind", [(True, "private"), (False, "private"), (True, "face")])
def test_logic_repair_after_previous_repair(open_phone, server, enabled, kind):
    server.images.append({"name": "old.png", "params": OLD})
    phone = open_phone()
    page = phone.page
    if enabled:
        enable(page)
    first = {**BOX, "kind": "union", "nsfw": True} if kind == "private" else {**BOX, "kind": "face"}
    server.save_picture(page.evaluate("""async (b) => { const w = await import('/m/js/workflow.js');
        return w.buildFix({ ...w.DEFAULTS, ckpt: 'x', lora: '' }, 'old.png', b, 1); }""", first))
    phone.open_first_image()
    page.click("#face")
    page.click("#faceWhat label:has([value=logic])")
    page.wait_for_selector("text=已框住上次")
    assert page.is_hidden("#facePower") and page.is_hidden("#faceWho")
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    g = server.prompts[-1]["prompt"]
    text = g["3"]["inputs"]["text"]
    assert g["64"]["inputs"]["denoise"] == 0.45
    if enabled and kind == "private":
        assert "anatomically correct" in text and "seamless blending" not in text
        assert g["61"]["inputs"]["width"] == 576
    else:
        assert "seamless blending" in text and "consistent lighting" in text
        assert "anatomically correct" not in text
        assert g["84"]["inputs"]["operation"] == "subtract"


def test_polish_supports_nsfw_switch(extension, monkeypatch):
    import importlib.util
    import re
    import sys
    import types

    # ComfyUI 才有 folder_paths，这里放一个假的
    monkeypatch.setitem(sys.modules, "folder_paths", types.SimpleNamespace(models_dir="models"))
    spec = importlib.util.spec_from_file_location("polish_private_test", extension / "polish.py")
    polish = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(polish)
    assert polish.build(["nsfw"]).startswith("rating: safe")
    assert not polish.build(["nsfw"], nsfw=True).startswith("rating: safe")
    assert polish.pick("nude", []) == []
    assert polish.pick("nude", [], nsfw=True) == ["nude"]
