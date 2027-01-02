"""出图和修复的工作流：直接在浏览器里调用 workflow.js，不点页面。"""
import itertools

import pytest

from fake_comfyui import ALPHA, BRAVO, CHECKPOINT

BASE = {"ckpt": CHECKPOINT, "lora": ALPHA, "character": "alpha, 1girl, solo, black hair", "strength": 0.8,
        "scene": "smile, street", "negative": "lowres, nsfw"}
BRAVO_ROLE = {"lora": BRAVO, "outfit": "", "character": "bravo, 1girl", "strength": 0.6, "edited": False}
WORDS_ONLY = {"lora": "", "outfit": "", "character": "1boy, tall", "strength": 0.6, "edited": False}
BOX = {"x": 100, "y": 100, "w": 300, "h": 300, "width": 832, "height": 1216, "power": 1}


@pytest.fixture
def workflow(open_phone):
    page = open_phone(everything=False).page

    def call(code, *args):
        return page.evaluate(f"async (args) => {{ const w = await import('/m/js/workflow.js'); return ({code})(w, ...args); }}", list(args))
    return call


@pytest.fixture
def build(workflow):
    return lambda **params: workflow("(w, p) => w.buildWorkflow({ ...w.DEFAULTS, ...w.upgrade(p) }, 7)", {**BASE, **params})


def nodes(graph, kind):
    return [n for n in graph.values() if n["class_type"] == kind]


def check_links(graph):
    """每条线都要接到存在的节点，而且不能绕成圈。"""
    links = {i: [v[0] for v in n["inputs"].values() if isinstance(v, list)] for i, n in graph.items()}
    for i, targets in links.items():
        assert all(t in graph for t in targets), f"节点 {i} 接到了不存在的节点"

    def walk(i, path=()):
        assert i not in path, "工作流绕成圈了"
        for t in links[i]:
            walk(t, (*path, i))
    for i in graph:
        walk(i)


def slots(graph):
    """分开画时，从左到右每个位置的词。"""
    placed = [n["inputs"] for n in nodes(graph, "MaskComposite")]
    text = {}
    for n in nodes(graph, "ConditioningSetMask"):
        mask = graph[n["inputs"]["mask"][0]]["inputs"]
        text[mask["x"]] = graph[n["inputs"]["conditioning"][0]]["inputs"]["text"]
    assert len(placed) == len(text)
    return [text[x] for x in sorted(text)]


@pytest.mark.parametrize("size", ["832x1216", "1024x1024", "1216x832"])
@pytest.mark.parametrize("others", range(4))
def test_every_combination_is_a_valid_graph(build, size, others):
    roles = [BRAVO_ROLE, WORDS_ONLY, BRAVO_ROLE][:others]
    for apart, hires in itertools.product([True, False], repeat=2):
        check_links(build(size=size, others=roles, apart=apart, hires=hires))


def test_single_character_uses_only_its_own_lora(build):
    graph = build()
    assert [n["inputs"]["lora_name"] for n in nodes(graph, "LoraLoader")] == [ALPHA]
    assert "alpha" in graph["3"]["inputs"]["text"] and "smile" in graph["3"]["inputs"]["text"]
    assert not nodes(graph, "ConditioningSetMask")


def test_built_in_character_ignores_the_selected_lora(build):
    assert not nodes(build(source="known"), "LoraLoader")


def test_characters_follow_the_chosen_order(build):
    graph = build(others=[BRAVO_ROLE, WORDS_ONLY], order=[2, 0, 1])
    assert [s.split(", ")[0] for s in slots(graph)] == ["1boy", "alpha", "bravo"]


def test_people_are_counted_and_solo_is_removed(build):
    text = build(others=[BRAVO_ROLE, WORDS_ONLY])["3"]["inputs"]["text"]
    assert text.startswith("2girls, 1boy") and "solo" not in text


def test_the_same_lora_is_loaded_once(build):
    assert len(nodes(build(others=[BRAVO_ROLE, WORDS_ONLY, BRAVO_ROLE]), "LoraLoader")) == 2


@pytest.mark.parametrize("count", [2, 3, 4])
def test_masks_cover_the_whole_picture(build, count):
    graph = build(size="1216x832", others=[BRAVO_ROLE] * (count - 1))
    spans = sorted((n["inputs"]["x"], graph[graph[n["inputs"]["source"][0]]["inputs"]["mask"][0]]["inputs"]["width"])
                   for n in nodes(graph, "MaskComposite"))
    assert spans[0][0] == 0 and sum(spans[-1]) == 1216
    assert all(a[0] + a[1] > b[0] for a, b in zip(spans, spans[1:])), "两个人中间有空隙"


@pytest.mark.parametrize("side, order, apart", [("left", [1, 0], True), ("right", [0, 1], True), ("none", [0, 1], False), (None, [0, 1], False)])
def test_old_two_person_images_are_converted(workflow, side, order, apart):
    old = {**BASE, "lora2": BRAVO, "character2": "bravo, 1girl", "strength2": 0.55, "outfit2": "原装"}
    if side:
        old["side2"] = side
    new = workflow("(w, p) => w.upgrade(p)", old)
    assert (new["order"], new["apart"]) == (order, apart)
    assert new["others"][0]["lora"] == BRAVO and new["others"][0]["strength"] == 0.55
    assert "lora2" not in new


def test_broken_saved_settings_are_repaired(workflow):
    new = workflow("(w, p) => w.upgrade(p)", {"others": [BRAVO_ROLE] * 9, "order": [0, 0, 9]})
    assert len(new["others"]) == 3 and new["order"] == [0, 1, 2, 3]


@pytest.mark.parametrize("kind", ["face", "hand", "body", "leg", "back", "logic", "whole"])
def test_every_kind_of_repair_is_a_valid_graph(workflow, kind):
    for power in range(3):
        graph = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                         {**BASE, "others": [BRAVO_ROLE]}, {**BOX, "kind": kind, "who": 1, "power": power})
        check_links(graph)


def test_repair_uses_the_chosen_character(workflow):
    graph = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                     {**BASE, "others": [BRAVO_ROLE]}, {**BOX, "kind": "face", "who": 1})
    assert [n["inputs"]["lora_name"] for n in nodes(graph, "LoraLoader")] == [BRAVO]


def test_repairing_the_background_uses_no_lora(workflow):
    graph = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)", BASE, {**BOX, "kind": "back", "who": 0})
    assert not nodes(graph, "LoraLoader")


FIX = "(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)"


def test_repair_without_a_character(workflow):
    graph = workflow(FIX, BASE, {**BOX, "kind": "face", "who": -1})
    assert not nodes(graph, "LoraLoader") and "alpha" not in graph["3"]["inputs"]["text"]


@pytest.mark.parametrize("box", [
    {"x": 300, "y": 300, "w": 200, "h": 240}, {"x": 0, "y": 0, "w": 200, "h": 200},
    {"x": 632, "y": 1016, "w": 200, "h": 200}, {"x": 0, "y": 0, "w": 832, "h": 1216}, {"x": 50, "y": 700, "w": 700, "h": 64}])
def test_logic_repair_redraws_only_a_ring(workflow, box):
    b = {**BOX, **box, "kind": "logic", "who": -1}
    graph = workflow(FIX, BASE, b)
    check_links(graph)
    crop = graph["61"]["inputs"]
    assert crop["x"] >= 0 and crop["y"] >= 0 and crop["x"] + crop["width"] <= 832 and crop["y"] + crop["height"] <= 1216
    assert crop["x"] <= box["x"] and crop["x"] + crop["width"] >= box["x"] + box["w"]
    assert graph["64"]["inputs"]["denoise"] == 0.45 and not nodes(graph, "LoraLoader")
    assert graph["69"]["inputs"]["mask"] == nodes(graph, "SetLatentNoiseMask")[0]["inputs"]["mask"], "重画的和贴回去的要是同一块"
    assert all(v >= 0 for n in nodes(graph, "FeatherMask") for v in n["inputs"].values() if isinstance(v, int))


@pytest.mark.parametrize("kind", ["face", "back", "logic"])
def test_the_last_box_can_be_read_back(workflow, kind):
    for box in ({"x": 300, "y": 300, "w": 200, "h": 240}, {"x": 0, "y": 900, "w": 150, "h": 316}):
        found = workflow(FIX.replace("w.buildFix", "w.previousRepair(w.buildFix") + ")", BASE, {**BOX, **box, "kind": kind, "who": 0})
        assert found == {"box": box, "from": "other"}


def test_pictures_without_a_repair_have_no_box(workflow):
    assert workflow(FIX.replace("w.buildFix", "w.previousRepair(w.buildFix") + ")", BASE, {**BOX, "kind": "whole"}) is None
    assert workflow("(w, p) => w.previousRepair(w.buildWorkflow({ ...w.DEFAULTS, ...p }, 1))", BASE) is None
    assert workflow("(w) => w.previousRepair(null)") is None


@pytest.mark.parametrize("worn", ["goggles", "covered eyes", "eyewear on head", "glasses"])
def test_eyewear_is_kept_when_repairing_the_head(workflow, worn):
    graph = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                     {**BASE, "character": f"alpha, 1boy, black hair, {worn}, grey jacket"}, {**BOX, "kind": "face", "who": 0})
    assert worn in graph["3"]["inputs"]["text"], "不写的话会被画没"


def test_face_and_hair_are_repaired_together(workflow):
    graph = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                     {**BASE, "character": "alpha, 1girl, long hair, silver hair, yellow eyes, bangs, white dress", "scene": "smile, street"},
                     {**BOX, "kind": "face", "who": 0})
    text = graph["3"]["inputs"]["text"]
    assert all(w in text for w in ("silver hair", "bangs", "yellow eyes", "smile", "detailed hair")) and "dress" not in text


def test_background_repair_keeps_people_when_it_can_find_them(workflow):
    build = "(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)"
    plain = workflow(build, BASE, {**BOX, "kind": "back", "who": 0, "cutout": ""})
    assert not nodes(plain, "RemoveBackground")
    graph = workflow(build, BASE, {**BOX, "kind": "back", "who": 0, "cutout": "birefnet.safetensors"})
    check_links(graph)
    assert nodes(graph, "LoadBackgroundRemovalModel")[0]["inputs"]["bg_removal_name"] == "birefnet.safetensors"
    # 重画和贴回原图都要避开人
    keep = next(i for i, n in graph.items() if n["class_type"] == "InvertMask")
    noise, paste = nodes(graph, "SetLatentNoiseMask")[0], nodes(graph, "ImageCompositeMasked")[0]
    assert noise["inputs"]["mask"] == [keep, 0]
    assert graph[paste["inputs"]["mask"][0]]["inputs"]["source"] == [keep, 0]
    # 别的部位不受影响
    assert not nodes(workflow(build, BASE, {**BOX, "kind": "body", "who": 0, "cutout": "birefnet.safetensors"}), "RemoveBackground")
    # 再做逻辑重修时，还能找回这次的框
    box = workflow("(w, g) => { const r = w.previousRepair(g); return r.box; }", graph)
    old = workflow("(w, g) => { const r = w.previousRepair(g); return r.box; }", plain)
    assert box == old


# ---------- 修复不能只认一种写法 ----------

def repair_text(workflow, kind, character, scene="", **box):
    graph = workflow("(w, p, b) => w.buildFix({ ...w.DEFAULTS, ...w.upgrade(p) }, 'a.png', b, 7)",
                     {**BASE, "character": character, "scene": scene}, {**BOX, "kind": kind, "who": 0, **box})
    return graph["3"]["inputs"]["text"].split(", ")


@pytest.mark.parametrize("glove, dress", [("black gloves", "white dress"), ("black_gloves", "white_dress")])
def test_repair_reads_tags_with_spaces_or_underscores(workflow, glove, dress):
    who = f"foo, {glove}, {dress}"
    assert glove in repair_text(workflow, "hand", who)
    assert dress not in repair_text(workflow, "face", who)
    assert dress in repair_text(workflow, "body", who)


@pytest.mark.parametrize("nsfw", [False, True])
def test_background_repair_drops_body_words(workflow, nsfw):
    scene = "smile, medium breasts, (ass:1.2), stomach, collarbone, bare_feet, city street, night, best quality"
    words = repair_text(workflow, "back", "foo, 1girl", scene, nsfw=nsfw)
    assert words == ["city street", "night", "best quality", "no humans", "scenery", "highly detailed"]


def test_repair_does_not_leave_half_a_bracket(workflow):
    words = repair_text(workflow, "face", "foo, (long hair, white dress:1.2), (red eyes:1.1), name \\(game\\)")
    assert "long hair" in words and "(red eyes:1.1)" in words and "name \\(game\\)" in words
    whole = repair_text(workflow, "face", "foo, (long hair, bangs:1.2)")
    assert "(long hair" in whole and "bangs:1.2)" in whole, "整组都留下的，加权要保留"


@pytest.mark.parametrize("who, eyes", [("1boy, goggles, covered eyes", False), ("1girl, covered_eyes", False), ("1girl, closed eyes", False),
                                       ("1girl, sunglasses, eyewear on head", True), ("1girl, red eyes", True)])
def test_face_repair_does_not_ask_for_eyes_that_are_hidden(workflow, who, eyes):
    assert ("beautiful eyes" in repair_text(workflow, "face", who)) == eyes


def test_clothes_and_legs_repair_keep_the_trigger_words(workflow):
    who = "foo, foo casual, 1girl, long hair, white dress"
    trigger = workflow("(w, t) => w.triggers(t)", "\ufeff名称：甲\r\n\r\n[一]\r\n触发词：foo, foo casual\r\n特征词：1girl\r\n\r\n[二]\r\n触发词：foo, foo swim\r\n")
    for kind in ("body", "leg"):
        words = repair_text(workflow, kind, who, trigger=trigger)
        assert words[:2] == ["foo", "foo casual"] and "foo swim" not in words
    assert "foo" not in repair_text(workflow, "body", who), "没有 txt 就不猜"
