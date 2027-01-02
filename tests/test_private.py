"""私处修复：只在 NSFW 开关打开时使用新的修复方式。"""
import itertools

import pytest

from fake_comfyui import ALPHA, BRAVO, CHECKPOINT
from test_page import old_image  # noqa: F401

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


@pytest.mark.parametrize("enabled", [False, True])
@pytest.mark.parametrize("missing", [False, True])
def test_private_repair_panel(open_phone, server, enabled, missing):
    params = {**OLD, "lora": "missing_v1.safetensors" if missing else ALPHA}
    server.images.append({"name": "old.png", "params": params})
    phone = open_phone()
    if enabled:
        phone.page.click("#settingsOpen")
        phone.page.locator("#features label", has_text="启用NSFW").click()
        phone.page.click("#settingsClose")
    phone.open_first_image()
    phone.page.click("#face")
    page = phone.page
    group = page.locator('#faceGroup [data-group="private"]')
    if enabled:
        group.click()
    page.wait_for_timeout(200)
    stage = page.locator("#faceStage").bounding_box()
    page.mouse.click(stage["x"] + stage["width"] * 0.5, stage["y"] + stage["height"] * 0.5)

    if not enabled:
        assert not group.is_visible()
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
    # 私处修复和常规身体各自记住自己的档位
    page.locator("#facePower label", has_text="重画").click()
    page.locator('#faceGroup [data-group="normal"]').click()
    assert page.is_visible("#facePower")
    assert page.locator('#facePower input[value="1"]').is_checked()
    group.click()
    assert page.is_visible("#facePower")
    assert page.locator('#facePower input[value="2"]').is_checked()
    # 选了角色也不加载 LoRA
    page.locator("#faceWho label").nth(1).click()
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    g = server.prompts[-1]["prompt"]
    assert g["64"]["inputs"]["denoise"] == 0.9
    assert g["84"]["class_type"] == "SetLatentNoiseMask"
    assert not [n for n in g.values() if "Lora" in n["class_type"]]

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
        assert other["84"]["class_type"] == "SetLatentNoiseMask"
        # 通用模式的边长约为上次框长边的 1.6 倍，最少 384
        assert (other["61"]["inputs"]["width"], other["61"]["inputs"]["height"]) == (384, 384)
        words = other["3"]["inputs"]["text"].split(", ")
        assert "seamless blending" in words and "consistent lighting" in words
        assert "smile" in words and "street" in words
        assert "anatomically correct" not in words
        assert "extra penis" not in other["4"]["inputs"]["text"]
        assert not [n for n in other.values() if "Lora" in n["class_type"]]


def test_logic_is_inside_repair_panel(open_phone, server):
    server.images.append({"name": "old.png", "params": OLD})
    phone = open_phone()
    page = phone.page
    phone.open_first_image()
    assert page.locator("#logic").count() == 0
    page.click("#face")
    # 没开 NSFW 时，逻辑重修和脸、手这些部位在同一排
    assert page.locator("#faceWhat label:has([value=logic])").is_visible()
    page.locator("#faceWhat label:has([value=logic])").click()
    assert page.is_hidden("#facePower")
    page.click("#faceCancel")
    page.click("#close")
    page.click("#settingsOpen")
    page.locator("#features label", has_text="启用NSFW").click()
    page.click("#settingsClose")
    phone.open_first_image()
    assert page.locator("#logic").count() == 0
    page.click("#face")
    # 开了 NSFW 时，逻辑重修和“常规身体”“私处”在同一排
    assert page.locator('#faceGroup [data-group="logic"]').is_visible()
    assert page.locator("#faceWhat [value=logic]").is_hidden()
    page.locator('#faceGroup [data-group="logic"]').click()
    assert page.locator('#faceGroup [data-group="logic"]').get_attribute("aria-pressed") == "true"
    assert page.is_hidden("#facePower")
    assert page.is_visible("#faceStage")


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


@pytest.mark.parametrize("label,denoise", [(None, 0.55), ("轻修", 0.35), ("标准", 0.55), ("重画", 0.9)])
def test_private_tier_selected_in_panel(open_phone, server, label, denoise):
    server.images.append({"name": "old.png", "params": OLD})
    phone = open_phone()
    page = phone.page
    page.click("#settingsOpen")
    page.locator("#features label", has_text="启用NSFW").click()
    page.click("#settingsClose")
    phone.open_first_image()
    assert "power" not in OLD
    page.click("#reuse")
    phone.open_first_image()
    page.click("#face")
    page.locator('#faceGroup [data-group="private"]').click()
    assert [s.strip() for s in page.locator("#facePower label").all_inner_texts()] == ["轻修", "标准", "重画"]
    assert page.locator('#facePower input[value="1"]').is_checked()
    page.wait_for_timeout(200)
    stage = page.locator("#faceStage").bounding_box()
    page.mouse.click(stage["x"] + stage["width"] * 0.5, stage["y"] + stage["height"] * 0.5)
    if label:
        page.locator("#facePower label", has_text=label).click()
    assert f"强度 {denoise}" in page.locator("#faceText").inner_text()
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    g = server.prompts[-1]["prompt"]
    assert g["64"]["inputs"]["denoise"] == denoise
    assert g["82"]["inputs"]["left"] == (12 if denoise == 0.9 else 6)


def test_previous_repair_box_from_any_area_repair(workflow):
    box = {"x": 300, "y": 500, "w": 140, "h": 120, "width": 832, "height": 1216, "who": 0, "power": 1}
    found = workflow("""(w, p, b) => {
      const make = (o) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', o, 7);
      const face = make({ ...b, kind: 'face', nsfw: false });
      const hand = make({ ...b, kind: 'hand', nsfw: true });
      const priv = make({ ...b, kind: 'union', nsfw: true, who: -1, power: 2 });
      const logic = make({ ...b, kind: 'logic', nsfw: true, logicFrom: 'private' });
      const plain = make({ ...b, kind: 'logic', nsfw: false, logicFrom: 'other' });
      const whole = w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', { kind: 'whole', power: 1, width: 832, height: 1216 }, 7);
      return {
        face: w.previousRepair(face),
        hand: w.previousRepair(hand),
        priv: w.previousRepair(priv),
        logic: w.previousRepair(logic),
        plain: w.previousRepair(plain),
        whole: w.previousRepair(whole),
      };
    }""", OLD, box)
    for key in ("face", "hand"):
        assert found[key]["from"] == "other"
        assert found[key]["box"] == {"x": 300, "y": 500, "w": 140, "h": 120}
    assert found["priv"]["from"] == "private"
    assert found["priv"]["box"] == {"x": 300, "y": 500, "w": 140, "h": 120}
    assert found["logic"]["from"] == "private"
    assert found["plain"]["from"] == "other"
    assert found["whole"] is None


@pytest.mark.parametrize("power", [0, 1, 2, None], ids=["light", "standard", "redraw", "legacy"])
@pytest.mark.parametrize("size", [(832, 1216), (1664, 2432), (1165, 1702)])
def test_previous_private_box_removes_expansion(workflow, power, size):
    width, height = size
    boxes = [(100, 120, 140, 120), (0, 0, 64, 64), (width - 120, height - 100, 120, 100),
             (0, height - 100, 120, 100), (width - 120, 0, 120, 100),
             (3, 4, 133, 91), (width - 123, height - 104, 120, 100), (0, 0, width, height)]
    inputs = []
    for x, y, w, h in boxes:
        b = {"kind": "union", "x": x, "y": y, "w": w, "h": h, "width": width, "height": height,
             "nsfw": True, "who": -1}
        if power is not None:
            b["power"] = power
        inputs.append(b)
    found = workflow("""(w, p, boxes) => boxes.map((b) => {
      const g = w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7);
      return { found: w.previousRepair(g), denoise: g['64'].inputs.denoise };
    })""", OLD, inputs)
    for b, item in zip(inputs, found):
        assert item["found"] == {"box": {k: b[k] for k in ("x", "y", "w", "h")}, "from": "private"}
        assert item["denoise"] == (0.9 if power is None else [0.35, 0.55, 0.9][power])


def test_generic_logic_uses_ring_mask_around_previous_box(workflow):
    box = {"kind": "logic", "x": 276, "y": 263, "w": 266, "h": 266, "width": 832, "height": 1216,
           "nsfw": False, "who": -1, "power": 1, "logicFrom": "other"}
    g = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)", OLD, box)
    check(g)
    crop = g["61"]["inputs"]
    # 266 * 1.6 = 425.6，在 384 到 768 之间
    assert (crop["width"], crop["height"]) == (426, 426)
    assert (g["62"]["inputs"]["width"], g["62"]["inputs"]["height"]) == (1024, 1024)
    assert g["64"]["inputs"]["denoise"] == 0.45
    ring = g["83"]["inputs"]
    assert ring["operation"] == "subtract"
    outer = g["82"]["inputs"]
    assert outer["left"] == box["x"] - crop["x"] and outer["top"] == box["y"] - crop["y"]
    assert outer["right"] == crop["x"] + crop["width"] - box["x"] - box["w"]
    assert outer["bottom"] == crop["y"] + crop["height"] - box["y"] - box["h"]
    inner = g["85"]["inputs"]
    assert (inner["width"], inner["height"]) == (round(266 * 0.7), round(266 * 0.7))
    assert ring["x"] == round(box["x"] + (box["w"] - inner["width"]) / 2) - crop["x"]
    assert ring["y"] == round(box["y"] + (box["h"] - inner["height"]) / 2) - crop["y"]
    assert g["84"]["inputs"]["mask"] == ["83", 0]
    assert g["69"]["inputs"]["mask"] == ["83", 0]

    # 上一次本身是通用逻辑重修：从环形遮罩读回原来的框
    again = workflow("(w, p, b) => w.previousRepair(w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7))", OLD, box)
    assert again == {"box": {"x": 276, "y": 263, "w": 266, "h": 266}, "from": "other"}

    # 框很大时，边长最多 768，但仍要包住框
    big = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                   OLD, {**box, "x": 40, "y": 40, "w": 700, "h": 500})
    assert (big["61"]["inputs"]["width"], big["61"]["inputs"]["height"]) == (768, 768)
    huge = workflow("(w, p, b) => [w.fixArea(b).w, w.fixArea(b).h]", OLD, {**box, "x": 0, "y": 0, "w": 800, "h": 300})
    # 框比上限还宽时，这一边至少包住框，另一边按上限
    assert huge == [800, 768]

    # 私处模式仍然是 576 见方，遮罩盖住整块
    private = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                       OLD, {**box, "nsfw": True, "logicFrom": "private"})
    assert (private["61"]["inputs"]["width"], private["61"]["inputs"]["height"]) == (576, 576)
    assert "83" not in private
    assert private["82"]["inputs"]["left"] == 48


def test_background_is_picked_next_to_the_body_groups(open_phone, server, old_image):
    """背景和“常规身体”“私处”同一排，点了直接选中；展开的部位里没有空格子。"""
    phone = open_phone()
    page = phone.page
    page.click("#settingsOpen")
    page.locator("#features label", has_text="启用NSFW").click()
    page.click("#settingsClose")
    phone.open_first_image()
    page.click("#face")
    page.click("#faceGroup [data-group=normal]")
    assert page.locator("#faceWhat label:visible").all_inner_texts() == ["脸和头发", "手、手臂", "身体、衣服", "腿、脚"]
    page.click("#faceGroup [data-group=back]")
    assert page.locator("#faceGroup [data-group=back]").get_attribute("aria-pressed") == "true"
    assert page.is_hidden("#faceWhat") and page.is_hidden("#faceWho")
    assert page.is_disabled("#faceFixGo") and page.inner_text("#faceFixGo") == "先框住要修的地方"
    page.wait_for_timeout(200)
    stage = page.locator("#faceStage").bounding_box()
    page.mouse.click(stage["x"] + stage["width"] / 2, stage["y"] + stage["height"] / 2)
    assert page.inner_text("#faceFixGo") == "开始修"
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    assert not [n for n in server.prompts[-1]["prompt"].values() if n["class_type"] == "LoraLoader"]


@pytest.mark.parametrize("enabled,kind", [(True, "private"), (False, "private"), (True, "face")])
def test_logic_repair_after_previous_repair(open_phone, server, enabled, kind):
    # 从图片里读回上次的框，在面板里发起逻辑重修，提交的工作流要跟 NSFW 开关和上次的部位一致
    server.images.append({"name": "old.png", "params": OLD})
    phone = open_phone()
    page = phone.page
    if enabled:
        page.click("#settingsOpen")
        page.locator("#features label", has_text="启用NSFW").click()
        page.click("#settingsClose")
    box = {"x": 300, "y": 500, "w": 140, "h": 120, "width": 832, "height": 1216, "who": 0, "power": 1}
    first = {**box, "kind": "union", "nsfw": True} if kind == "private" else {**box, "kind": "face"}
    server.save_picture(page.evaluate("""async (b) => { const w = await import('/m/js/workflow.js');
        return w.buildFix({ ...w.DEFAULTS, ckpt: 'x', lora: '' }, 'old.png', b, 1); }""", first))
    phone.open_first_image()
    page.click("#face")
    if enabled:
        page.click('#faceGroup [data-group="logic"]')
    else:
        page.click("#faceWhat label:has([value=logic])")
    page.wait_for_selector("text=已找到上次修复的框")
    assert page.is_hidden("#facePower") and page.is_hidden("#faceWho")
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    g = server.prompts[-1]["prompt"]
    check(g)
    text = g["3"]["inputs"]["text"]
    assert g["64"]["inputs"]["denoise"] == 0.45
    assert not [n for n in g.values() if n["class_type"] == "LoraLoader"]
    if enabled and kind == "private":
        assert "anatomically correct" in text and "seamless blending" not in text
        assert g["61"]["inputs"]["width"] == 576
    else:
        assert "seamless blending" in text and "consistent lighting" in text
        assert "anatomically correct" not in text
        assert g["83"]["inputs"]["operation"] == "subtract"
        assert g["61"]["inputs"]["width"] == 384
        crop = g["61"]["inputs"]
        outer = g["82"]["inputs"]
        assert (crop["x"] + outer["left"], crop["y"] + outer["top"]) == (300, 500)
    previous = page.evaluate("""async (g) => { const w = await import('/m/js/workflow.js'); return w.previousRepair(g); }""", g)
    assert previous["from"] == ("private" if enabled and kind == "private" else "other")
    if not (enabled and kind == "private"):
        assert previous["box"] == {k: box[k] for k in ("x", "y", "w", "h")}


@pytest.mark.parametrize("kind", ["private0", "private1", "private2", "private3", "face"])
def test_task_list_names_the_repaired_part(open_phone, server, kind):
    server.images.append({"name": "old.png", "params": OLD})
    phone = open_phone()
    page = phone.page
    page.click("#settingsOpen")
    page.locator("#features label", has_text="启用NSFW").click()
    page.click("#settingsClose")
    phone.open_first_image()
    page.click("#face")
    if kind == "face":
        page.click('#faceGroup [data-group="normal"]')
        page.click('#faceWhat label:has([value="face"])')
        expected = "修复 脸和头发"
    else:
        page.click('#faceGroup [data-group="private"]')
        page.locator("#facePrivate label").nth(int(kind[-1])).click()
        expected = "修复 私处"
    page.wait_for_timeout(200)
    stage = page.locator("#faceStage").bounding_box()
    page.mouse.click(stage["x"] + stage["width"] * 0.5, stage["y"] + stage["height"] * 0.5)
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    page.wait_for_selector("#facePanel", state="hidden")
    page.click("#tasksOpen")
    page.wait_for_selector("#tasksMine li")
    title = page.locator("#tasksMine li b").first.inner_text()
    assert title.split("#")[0] == "alpha、bravo · " + expected
    task = server.prompts[-1]["extra_data"]["mobile_task"]
    assert task["label"] == expected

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
