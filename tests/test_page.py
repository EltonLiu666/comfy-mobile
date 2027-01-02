"""在手机大小的浏览器里实际点一遍。"""
import pytest

from fake_comfyui import ALPHA, BRAVO, CHARLIE, CHECKPOINT

LONG_NEGATIVE = ", ".join(f"bad thing {i}" for i in range(80)) + ",\n(worst quality:1.4), ugly"


def test_first_visit_shows_only_the_basics(open_phone):
    phone = open_phone(everything=False)
    assert phone.page.is_visible("#scene") and phone.page.is_visible("#negative")
    phone.page.evaluate("localStorage.clear()")
    phone.page.evaluate("localStorage.ready = 1")
    phone.open()
    assert not phone.page.is_visible("#roleAdd") and not phone.page.is_visible("#hires")


def test_draw_sends_what_is_on_the_page(open_phone):
    phone = open_phone()
    phone.page.fill("#scene", "smile, beach")
    phone.page.select_option("#lora", ALPHA)
    graph = phone.draw()
    assert "smile, beach" in graph["3"]["inputs"]["text"] and "alpha" in graph["3"]["inputs"]["text"]
    assert graph["2"]["inputs"]["lora_name"] == ALPHA


def test_page_never_scrolls_sideways(open_phone):
    phone = open_phone()
    for _ in range(3):
        phone.page.click("#roleAdd")
    assert phone.page.evaluate("document.documentElement.scrollWidth <= innerWidth")


# ---------- 负面词 ----------

def test_switching_lora_never_changes_the_negative_prompt(open_phone):
    phone = open_phone()
    phone.page.fill("#negative", LONG_NEGATIVE)
    for lora, outfit in [(ALPHA, "便服"), (BRAVO, "换装"), (ALPHA, "校服"), (CHARLIE, None), ("", None)]:
        phone.page.select_option("#lora", lora)
        if outfit:
            phone.page.click(f"#outfit >> text={outfit}")
        sent = phone.draw()["4"]["inputs"]["text"]
        assert phone.page.input_value("#negative") == LONG_NEGATIVE
        assert sent.startswith("bad thing 0") and "(worst quality:1.4), ugly" in sent
        assert ("school uniform" in sent) == (outfit == "便服"), "“不要”的词只该在这套服装下出现"


def test_words_in_the_prompt_are_not_avoided(open_phone):
    phone = open_phone()
    phone.page.select_option("#lora", ALPHA)
    phone.page.click("#outfit >> text=便服")
    phone.page.fill("#scene", "school uniform, street")
    assert "school uniform" not in phone.draw()["4"]["inputs"]["text"]


# ---------- 多人 ----------

def add_role(phone, lora=None):
    phone.page.click("#roleAdd")
    if lora:
        phone.page.locator(".role").last.locator("select").select_option(lora)


def test_add_up_to_four_characters(open_phone):
    phone = open_phone()
    phone.page.select_option("#lora", ALPHA)
    add_role(phone, BRAVO)
    assert "bravo" in phone.page.input_value("#character2")
    assert phone.page.is_hidden("#roleWarn")
    add_role(phone)
    assert phone.page.is_visible("#roleWarn"), "超过两个人要提醒"
    add_role(phone, CHARLIE)
    assert phone.page.is_disabled("#roleAdd")


def test_drag_changes_positions_and_survives_reload(open_phone):
    phone = open_phone()
    phone.page.select_option("#lora", ALPHA)
    add_role(phone, BRAVO)
    add_role(phone, CHARLIE)
    phone.page.locator("#order").scroll_into_view_if_needed()
    phone.drag('.chip[data-who="0"]', 300)
    assert phone.params()["order"] == [1, 2, 0]
    assert phone.page.get_attribute("#main", "data-view") == "form", "拖站位时不能翻页"
    phone.open()
    assert phone.params()["order"] == [1, 2, 0] and phone.page.locator(".role").count() == 2


def test_removing_a_character_keeps_the_rest(open_phone):
    phone = open_phone()
    add_role(phone, BRAVO)
    add_role(phone, CHARLIE)
    phone.page.locator(".role").first.locator(".head button").click()
    p = phone.params()
    assert [r["lora"] for r in p["others"]] == [CHARLIE] and sorted(p["order"]) == [0, 1]


def test_turning_the_feature_off_and_on_restores_characters(open_phone):
    phone = open_phone()
    add_role(phone, BRAVO)
    switch = phone.page.locator("#features label", has_text="多人同框")
    phone.page.click("#settingsOpen")
    switch.click()
    assert phone.params()["others"] == []
    switch.click()
    assert [r["lora"] for r in phone.params()["others"]] == [BRAVO]


# ---------- 终止任务 ----------

def test_stop_leaves_desktop_jobs_alone(open_phone, server):
    phone = open_phone(params={"count": 4})
    first = server.add_desktop_job()
    phone.wait(lambda: phone.page.is_visible("#job"))
    assert phone.page.is_hidden("#stop"), "只有电脑的任务时，不该出现按钮"
    phone.page.click("#go")
    phone.wait(lambda: len(server.prompts) == 4)
    phone.page.wait_for_selector("#go:enabled")
    last = server.add_desktop_job()
    phone.page.click("#stop")
    phone.wait(lambda: len(server.stopped) == 4)
    phone.page.wait_for_selector("#stop", state="hidden")
    assert [i for i, _ in server.running + server.pending] == [first, last]


def test_stop_interrupts_the_running_phone_job(open_phone, server):
    phone = open_phone()
    phone.page.click("#go")
    phone.wait(lambda: server.running)
    desktop = server.add_desktop_job()
    phone.page.click("#stop")
    phone.wait(lambda: server.stopped)
    assert [i for i, _ in server.running] == [desktop]


# ---------- 任务列表 ----------

@pytest.fixture
def busy_phone(open_phone, server):
    """电脑的任务在跑，手机的 4 张排在后面，最后还有一个电脑的。任务列表已经打开。"""
    phone = open_phone(params={"count": 4})
    phone.page.select_option("#lora", ALPHA)
    phone.page.fill("#scene", "smile, beach")
    phone.desktop = [server.add_desktop_job()]
    phone.page.click("#go")
    phone.wait(lambda: len(server.pending) == 4)
    phone.page.wait_for_selector("#go:enabled")
    phone.desktop.append(server.add_desktop_job())
    phone.page.click("#tasksOpen")
    phone.page.wait_for_selector("#tasksOther li:nth-child(2)")
    return phone


def left(server):
    return [i for i, _ in server.running + server.pending]


def test_list_separates_this_phone_from_other_devices(busy_phone):
    mine = busy_phone.page.locator("#tasksMine li").all_inner_texts()
    assert len(mine) == 4 and "1/4" in mine[0] and "4/4" in mine[3]
    assert "alpha" in mine[0] and "smile, beach" in mine[0] and "前面还有 1 个" in mine[0]
    other = busy_phone.page.locator("#tasksOther li").all_inner_texts()
    assert "电脑上的 ComfyUI" in other[0] and "正在运行" in other[0] and "前面还有 5 个" in other[1]


def test_cancel_one_of_my_tasks(busy_phone, server):
    page = busy_phone.page
    page.locator("#tasksMine li").nth(1).locator("button").click()
    page.wait_for_function("document.querySelectorAll('#tasksMine li').length === 3")
    assert "2/4" not in page.inner_text("#tasksMine") and len(server.stopped) == 1
    assert "共 3 张" in page.inner_text("#status")


def test_cancel_all_of_mine_leaves_the_others(busy_phone, server):
    busy_phone.page.click("#tasksStop")
    busy_phone.page.wait_for_selector("#tasksMineBox", state="hidden")
    assert left(server) == busy_phone.desktop


def test_cancelling_other_devices_needs_two_taps(busy_phone, server):
    button = busy_phone.page.locator("#tasksOther li").first.locator("button")
    button.click()
    busy_phone.page.wait_for_selector("text=确定取消？")
    assert not server.stopped, "点一次不能真的取消"
    button.click()
    busy_phone.wait(lambda: server.stopped == busy_phone.desktop[:1])
    busy_phone.page.wait_for_function("document.querySelector('#tasksMine .state').textContent === '准备中'")
    assert len(left(server)) == 5


def test_cancelling_the_running_one_does_not_count_as_finished(open_phone, server):
    phone = open_phone(params={"count": 2})
    phone.page.click("#go")
    phone.wait(lambda: server.pending)
    phone.page.wait_for_selector("#go:enabled")
    phone.page.click("#tasksOpen")
    phone.page.locator("#tasksMine li button").first.click()
    phone.page.wait_for_function("document.querySelectorAll('#tasksMine li').length === 1")
    phone.page.wait_for_timeout(200)
    assert "第 1 张，共 1 张" in phone.page.inner_text("#status")


def test_failed_cancel_keeps_the_task(busy_phone):
    busy_phone.page.route("**/queue", lambda r: r.fulfill(status=500) if r.request.method == "POST" else r.fallback())
    busy_phone.page.locator("#tasksMine li button").first.click()
    busy_phone.page.wait_for_selector("text=没取消成")
    assert busy_phone.page.locator("#tasksMine li").count() == 4
    assert busy_phone.page.locator("#tasksMine li button:enabled").count() == 4


def test_many_tasks_from_another_device_are_folded(open_phone, server):
    phone = open_phone()
    server.add_other_phone_jobs(16)
    phone.page.click("#go")
    phone.page.wait_for_selector("text=前面还有 16 个")
    phone.page.click("#tasksOpen")
    phone.page.wait_for_selector("text=其他手机或浏览器，16 个任务")
    row = phone.page.locator("#tasksOther", has_text="other · 16/16").locator("li li").last
    assert row.is_hidden() and phone.page.locator("#tasksMine li").count() == 1
    phone.page.click("#tasksOther summary")
    row.locator("button").click()
    phone.page.wait_for_selector("text=确定取消？")
    assert row.is_visible(), "刷新列表后要保持展开"
    row.locator("button").click()
    phone.page.wait_for_selector("text=其他手机或浏览器，15 个任务")
    assert len(server.stopped) == 1


# ---------- 旧图和修复 ----------

@pytest.fixture
def old_image(server):
    """1.0 时期出的双人图，参数还是旧格式，第二个人在右边。"""
    server.images.append({"name": "old.png", "params": {
        "size": "832x1216", "seed": 5, "ckpt": CHECKPOINT, "scene": "smile, street", "negative": "lowres",
        "lora": ALPHA, "character": "alpha, 1girl", "lora2": BRAVO, "character2": "bravo, 1girl", "side2": "right"}})


def test_reuse_an_old_two_person_image(open_phone, old_image):
    phone = open_phone()
    phone.open_first_image()
    phone.page.click("#reuse")
    phone.page.wait_for_selector(".role")
    p = phone.params()
    assert p["others"][0]["lora"] == BRAVO and p["order"] == [0, 1] and p["seed"] == 5
    assert phone.page.input_value("#character2") == "bravo, 1girl"


@pytest.mark.parametrize("position, lora", [(0.2, ALPHA), (0.8, BRAVO)])
def test_repair_knows_who_is_in_the_box(open_phone, server, old_image, position, lora):
    phone = open_phone()
    phone.open_first_image()
    phone.page.click("#face")
    # 有的版本要先选部位的分类
    group = phone.page.locator('#faceGroup [data-group="normal"]')
    if group.count() and group.is_visible():
        group.click()
    phone.page.wait_for_timeout(200)
    stage = phone.page.locator("#faceStage").bounding_box()
    phone.page.mouse.click(stage["x"] + stage["width"] * position, stage["y"] + stage["height"] * 0.3)
    phone.page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    graph = server.prompts[-1]["prompt"]
    assert [n["inputs"]["lora_name"] for n in graph.values() if n["class_type"] == "LoraLoader"] == [lora]


def test_logic_repair_starts_from_the_last_box(open_phone, server, old_image):
    phone = open_phone()
    page = phone.page
    box = {"kind": "face", "x": 300, "y": 300, "w": 200, "h": 240, "width": 832, "height": 1216, "power": 1, "who": 0}
    server.save_picture(page.evaluate("""async (b) => { const w = await import('/m/js/workflow.js');
        return w.buildFix({ ...w.DEFAULTS, ckpt: 'x', lora: '' }, 'old.png', b, 1); }""", box))
    phone.open_first_image()
    page.click("#face")
    page.click("#faceWhat label:has([value=logic])")
    page.wait_for_selector("text=已找到上次修复的框")
    assert page.is_hidden("#facePower") and page.is_hidden("#faceWho")
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    graph = server.prompts[-1]["prompt"]
    ring = next(n for n in graph.values() if n["class_type"] == "MaskComposite")
    soft = graph[ring["inputs"]["destination"][0]]["inputs"]   # 外面那圈，宽度就是裁剪的边到框的距离
    assert (graph["61"]["inputs"]["x"] + soft["left"], graph["61"]["inputs"]["y"] + soft["top"]) == (300, 300)


def test_repair_can_skip_the_character(open_phone, server, old_image):
    phone = open_phone()
    phone.open_first_image()
    phone.page.click("#face")
    phone.page.wait_for_timeout(200)
    stage = phone.page.locator("#faceStage").bounding_box()
    phone.page.mouse.click(stage["x"] + stage["width"] * 0.8, stage["y"] + stage["height"] * 0.3)
    assert phone.page.locator("#faceWho label:has(:checked)").inner_text() == "bravo", "先按位置自动认"
    phone.page.click("#faceWho label:has([value=\"-1\"])")
    phone.page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    assert not [n for n in server.prompts[-1]["prompt"].values() if n["class_type"] == "LoraLoader"]


# ---------- 通知 ----------

# 测试用的浏览器收不了真的推送，换成假的：已经允许、已经登记过
PUSH = """
const sub = { endpoint: "https://web.push.apple.com/x", toJSON: () => ({ endpoint: "https://web.push.apple.com/x", keys: { p256dh: "K", auth: "A" } }), unsubscribe: async () => true };
const reg = { pushManager: { getSubscription: async () => sub, subscribe: async () => sub }, getNotifications: async () => [], update: async () => {}, active: {} };
const sw = Object.assign(new EventTarget(), { ready: Promise.resolve(reg), getRegistration: async () => reg, register: async () => reg, controller: {} });
Object.defineProperty(navigator, "serviceWorker", { value: sw });
window.PushManager = window.PushManager ?? class {};
window.Notification = Object.assign(class {}, { permission: "granted", requestPermission: async () => "granted" });
window.fromNotification = () => sw.dispatchEvent(new MessageEvent("message", { data: "shots" }));
localStorage.offline = "1"; localStorage.push = "1";
"""


@pytest.fixture
def push_phone(open_phone, server):
    phone = open_phone(script=PUSH)
    phone.wait(lambda: server.pushes)
    phone.page.click("#settingsOpen")
    return phone


def settings(server):
    return [b["want"] for what, b in server.pushes if what == "on"][-1]


def test_phone_reports_its_choices_when_connected(push_phone, server):
    what, body = server.pushes[0]
    assert what == "on" and body["quiet"] and body["p256dh"] == "K" and body["device"]
    assert body["want"] == {"mode": "each", "failed": True, "others": False, "started": False, "names": False}


def test_changing_a_choice_is_saved_on_the_computer(push_phone, server):
    page = push_phone.page
    page.click("#pushMore label:has([value=all])")
    push_phone.wait(lambda: settings(server)["mode"] == "all")
    page.click("#pushMore label:has([value=names])")
    push_phone.wait(lambda: settings(server)["names"])
    push_phone.open()
    page.click("#settingsOpen")
    assert page.is_checked("#pushMore [value=all]") and page.is_checked("#pushMore [value=names]")


def test_choice_is_sent_again_after_reconnecting(push_phone, server):
    server.push_works = False
    push_phone.page.click("#pushMore label:has([value=others])")
    push_phone.page.wait_for_selector("text=连上后会自动生效")
    server.push_works = True
    server.cut()
    push_phone.wait(lambda: settings(server)["others"])
    assert push_phone.page.is_checked("#pushMore [value=others]")


def test_submitted_tasks_carry_what_the_message_needs(push_phone, server):
    page = push_phone.page
    page.click("#settingsClose")
    page.select_option("#lora", ALPHA)
    page.click("#count label:has([value='2'])")
    page.click("#go")
    push_phone.wait(lambda: len(server.prompts) == 2)
    tasks = [x["extra_data"]["mobile_task"] for x in server.prompts]
    assert [t["label"] for t in tasks] == ["1/2", "2/2"] and {t["name"] for t in tasks} == {"alpha"}
    assert {t["device"] for t in tasks} == {server.pushes[0][1]["device"]}


def test_tapping_a_message_shows_the_pictures(push_phone):
    push_phone.page.click("#settingsClose")
    push_phone.page.evaluate("fromNotification()")
    assert push_phone.page.get_attribute("#main", "data-view") == "shots"


def test_task_list_shows_the_number_used_in_messages(busy_phone, server):
    first = [i for i, w in server.pending if w.startswith("mobile-")][0]
    assert f"#{first[:4].upper()}" in busy_phone.page.locator("#tasksMine li").first.inner_text()


# ---------- 应用锁 ----------

def locked(open_phone):
    """设好密码 2580，然后刷新到解锁页。"""
    phone = open_phone()
    page = phone.page
    page.click("#settingsOpen")
    page.click("label:has(#lockOn)")
    for _ in range(2):
        for n in "2580":
            page.click(f"#pad button:text-is('{n}')")
        page.wait_for_timeout(300)
    if page.is_visible("#lockSkip"):
        page.click("#lockSkip")
    page.reload()
    page.wait_for_selector("#gate[open]")
    return page


def test_unlock_with_a_real_keyboard(open_phone):
    page = locked(open_phone)
    page.keyboard.type("25")
    assert page.input_value("#code") == "25"
    # 点过屏幕上的按键、点过空白处，键盘都要继续管用
    page.click("#pad button:text-is('1')")
    page.keyboard.press("Backspace")
    page.click("#lockTitle")
    page.keyboard.press("x")
    page.keyboard.press("Numpad8")
    assert page.input_value("#code") == "258"
    page.keyboard.press("0")
    page.wait_for_selector("#gate[open]", state="detached")


def test_wrong_password_then_keyboard_still_works(open_phone):
    page = locked(open_phone)
    page.keyboard.type("1111")
    page.wait_for_function("document.querySelector('#lockText').textContent === '密码不对。'")
    assert page.is_visible("#gate")
    page.keyboard.type("2580")
    page.wait_for_selector("#gate[open]", state="detached")


def test_chinese_input_method_digits_count_once(open_phone):
    page = locked(open_phone)
    page.evaluate("""for (const code of ["Digit2", "Numpad5"])
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Process", code, bubbles: true }))""")
    assert page.input_value("#code") == "25"


# ---------- 提示词库、最近使用、LoRA 名称 ----------

def test_recent_prompts_are_recorded_and_imported(open_phone):
    phone = open_phone()
    page = phone.page
    page.select_option("#lora", ALPHA)
    page.fill("#scene", "beach, sunset")
    page.fill("#negative", "lowres")
    phone.draw()
    phone.draw()   # 一样的只算一条
    page.select_option("#lora", "")
    page.fill("#scene", "forest")
    page.click("label:has([name=size][value='1216x832'])")
    page.click("[data-view=lib]")
    page.click("label:has([name=libTab][value=past])")
    assert page.locator("#past li").count() == 1
    assert page.locator("#past li").first.bounding_box()["height"] < 64
    page.click("#past button")
    assert page.locator("#pastParts p").first.inner_text() == "beach, sunset"
    page.locator("#pastParts button").first.click()
    page.wait_for_selector("#pastParts >> text=已复制")
    page.click("#pastUse")
    assert not page.is_visible("#pastItem")
    p = phone.params()
    assert (p["scene"], p["negative"], p["lora"], p["size"]) == ("beach, sunset", "lowres", ALPHA, "1216x832")
    assert "alpha" in p["character"] and "time" not in p
    # 导入前写的也留着
    page.reload()
    page.wait_for_selector("#go:enabled")
    page.click("[data-view=lib]")
    page.click("label:has([name=libTab][value=past])")
    assert "forest" in page.locator("#past li").first.inner_text()
    page.locator("#past button").first.click()
    page.click("#pastRemove")
    assert page.locator("#past li").count() == 1


def test_only_twenty_recent_prompts_are_kept(open_phone):
    phone = open_phone(history=[{"time": i, "scene": f"scene {i}", "negative": "", "source": "lora", "known": None, "lora": "", "outfit": "",
                                 "character": "", "strength": 0.8, "others": [], "order": [0], "apart": True} for i in range(20)])
    phone.page.fill("#scene", "newest")
    phone.draw()
    saved = phone.page.evaluate("JSON.parse(localStorage.history).map((x) => x.scene)")
    assert len(saved) == 20 and saved[0] == "newest" and "scene 19" not in saved


@pytest.mark.parametrize("place, box", [("画面", "#scene"), ("不想出现的内容", "#negative"), ("alpha 的角色词", "#character"), ("bravo 的角色词", "#character2")])
def test_saved_prompt_goes_where_you_choose(open_phone, place, box):
    phone = open_phone()
    page = phone.page
    page.select_option("#lora", ALPHA)
    page.click("#roleAdd")
    page.select_option("#roles .role select", BRAVO)
    boxes = ["#scene", "#negative", "#character", "#character2"]
    before = {b: page.input_value(b) for b in boxes}
    page.click("[data-view=lib]")
    page.locator("#entries li").first.locator("text=粘贴到").click()
    page.locator("#pasteTo button", has_text=place).click()
    page.click("[data-view=form]")
    for b in boxes:
        now = page.input_value(b)
        assert now.startswith(before[b]) and ("black suit" in now) == (b == box)


def test_lora_shows_the_name_from_its_txt(open_phone, monkeypatch):
    import fake_comfyui
    monkeypatch.setitem(fake_comfyui.NOTES, ALPHA, "\ufeff名称：小红\r\n\r\n" + fake_comfyui.NOTES[ALPHA])
    monkeypatch.setitem(fake_comfyui.NOTES, CHARLIE, "名称：小明\n1boy, tall")
    page = open_phone().page
    texts = page.locator("#lora option").all_inner_texts()
    assert "小红" in texts and "小明" in texts
    page.select_option("#lora", CHARLIE)
    assert page.input_value("#character") == "1boy, tall"   # 名称不能混进提示词
    page.select_option("#lora", ALPHA)
    assert "小红" not in page.input_value("#character")
    page.click("#roleAdd")
    assert page.locator("#order .chip").first.inner_text().endswith("小红")


# ---------- 自动发现新版本 ----------

def news(version):
    return {"state": "new", "version": "1.0.1", "latest": version, "restart": False, "news": [{"version": version, "date": "", "notes": ["something"]}]}


@pytest.fixture
def release(open_phone):
    """连着一台装了 1.0.1 正式版的电脑。改 computer["found"] 就是电脑又查到了新版。"""
    computer = {"found": None}
    phone = open_phone()
    phone.context.route("**/m/api/version", lambda r: r.fulfill(json={"version": "1.0.1", "restart": False, "found": computer["found"]}))
    phone.computer = computer
    return phone


def test_new_version_pops_up_when_opening_the_page(release):
    release.computer["found"] = news("1.0.2")
    release.open()
    release.page.wait_for_selector("#updateBox[open] >> text=v1.0.2 更新")


def test_new_version_pops_up_while_the_page_is_open(release, server):
    release.open()
    release.page.wait_for_function("document.querySelector('#version').textContent.includes('1.0.1')")
    assert not release.page.is_visible("#updateBox")
    server.say("mobile_update", news("1.0.2"))
    release.page.wait_for_selector("#updateBox[open] >> text=v1.0.2 更新")


def test_not_now_only_silences_that_version(release, server):
    page = release.page
    release.computer["found"] = news("1.0.2")
    release.open()
    page.wait_for_selector("#updateBox[open]")
    page.click("#noticeLater")
    release.open()
    page.wait_for_timeout(1500)
    assert not page.is_visible("#updateBox")
    server.say("mobile_update", news("1.0.3"))
    page.wait_for_selector("#updateBox[open] >> text=v1.0.3 更新")


# ---------- 修复面板给图片让地方 ----------

def picture(page):
    """图片在屏幕上实际多宽、多高（去掉四周的留白）。"""
    page.wait_for_timeout(150)
    stage = page.locator("#faceStage").bounding_box()
    return stage["width"], stage["height"]


def test_repair_options_can_be_tucked_away(open_phone, server, old_image):
    phone = open_phone()
    page = phone.page
    phone.open_first_image()
    page.click("#face")
    page.click("label:has([name=facePower][value='2'])")
    small = picture(page)
    spot = page.locator("#faceStage").bounding_box()
    page.mouse.click(spot["x"] + spot["width"] / 2, spot["y"] + spot["height"] / 2)
    before = page.locator("#faceBox").bounding_box()
    page.click("#faceTuck")
    big = picture(page)
    assert big[0] > small[0] * 1.2 and not page.is_visible("#facePower")
    assert "脸和头发" in page.inner_text("#faceSum") and "重画" in page.inner_text("#faceSum")
    # 框跟着图片一起放大，框住的还是同一块
    after = page.locator("#faceBox").bounding_box()
    assert after["width"] / before["width"] == pytest.approx(big[0] / small[0], rel=0.02)
    # 收着也能重新框、直接开始修
    spot = page.locator("#faceStage").bounding_box()
    page.mouse.move(spot["x"] + 10, spot["y"] + 10)
    page.mouse.down()
    page.mouse.move(spot["x"] + 120, spot["y"] + 100, steps=4)
    page.mouse.up()
    page.click("#faceTuck")
    assert page.is_visible("#facePower") and page.inner_text("#faceTuck") == "收起选项"
    page.click("#faceTuck")
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)


def test_repair_panel_sits_beside_the_picture_on_a_wide_screen(open_phone, old_image):
    phone = open_phone()
    page = phone.page
    page.set_viewport_size({"width": 1300, "height": 800})
    phone.open_first_image()
    page.click("#face")
    assert picture(page)[1] > 650
    panel, stage = page.locator("#facePanel").bounding_box(), page.locator("#faceStage").bounding_box()
    assert panel["x"] >= stage["x"] + stage["width"] - 1 and panel["height"] > 790
    assert not page.is_visible("#faceTuck")
    page.click("#faceCancel")
    assert page.is_visible("#viewActions")


# ---------- 修过的图、缺 LoRA 的图 ----------

def test_reusing_a_repaired_image_says_the_repair_is_not_included(open_phone, server, old_image):
    phone = open_phone()
    page = phone.page
    phone.open_first_image()
    page.click("#reuse")
    page.wait_for_timeout(400)
    assert "修复过" not in page.inner_text("#notice"), "没修过的图不用提"
    server.save_picture({"60": {"class_type": "LoadImage", "inputs": {"image": "mobile/img_00001_.png [output]"}}})
    phone.open()
    phone.open_first_image()
    page.click("#reuse")
    page.wait_for_function("document.querySelector('#notice').textContent.includes('不带修复')")


def test_repair_without_the_lora_tells_what_to_do(open_phone, server):
    server.images.append({"name": "img_00001_.png", "time": 1, "params": {
        "source": "lora", "lora": "someone_else.safetensors", "character": "foo, 1girl", "scene": "street", "negative": "", "strength": 0.8,
        "ckpt": "not_here.safetensors", "size": "832x1216", "steps": 24, "cfg": 5, "seed": 3}})
    phone = open_phone()
    page = phone.page
    phone.open_first_image()
    page.click("#face")
    page.wait_for_timeout(200)
    spot = page.locator("#faceStage").bounding_box()
    page.mouse.click(spot["x"] + spot["width"] / 2, spot["y"] + spot["height"] / 2)
    page.click("#faceFixGo")
    page.wait_for_selector("#faceText >> text=不选")
    assert not server.prompts
    page.locator("#faceWho label", has_text="不选").click()
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    graph = server.prompts[-1]["prompt"].values()
    assert not [n for n in graph if n["class_type"] == "LoraLoader"]
    assert [n["inputs"]["ckpt_name"] for n in graph if n["class_type"] == "CheckpointLoaderSimple"] != ["not_here.safetensors"]


# ---------- 大图缩放 ----------

def fingers(page):
    """两根手指：给出每一步两指的位置。"""
    touch = page.context.new_cdp_session(page)
    def go(*steps):
        for i, points in enumerate(steps):
            touch.send("Input.dispatchTouchEvent", {"type": "touchStart" if not i else "touchMove", "touchPoints": [{"x": x, "y": y, "id": n} for n, (x, y) in enumerate(points)]})
        touch.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(80)
    return go


def big_at(page):
    return page.evaluate("(() => { const r = document.querySelector('#big').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()")


def test_pinch_zooms_only_the_picture(open_phone, server):
    server.images += [{"name": f"img_0000{i}_.png", "time": i, "params": {"seed": i, "size": "832x1216"}} for i in (1, 2)]
    phone = open_phone()
    page = phone.page
    phone.open_first_image()
    page.wait_for_timeout(200)
    shown, button, first = page.get_attribute("#big", "src"), page.locator("#close").bounding_box(), big_at(page)
    go = fingers(page)
    go([(150, 300), (250, 300)], [(100, 300), (300, 300)], [(50, 300), (350, 300)])
    assert big_at(page)[2] / first[2] == pytest.approx(3, rel=0.05)
    assert page.locator("#close").bounding_box() == button, "按钮不能跟着变大"
    # 放大后一根手指是挪图，不会翻到下一张，也不会露出边
    before = big_at(page)
    go([(300, 300)], [(200, 260)], [(40, 200)])
    now = big_at(page)
    assert now[0] < before[0] and page.get_attribute("#big", "src") == shown
    go([(300, 300)], [(20, 300)]); go([(300, 300)], [(20, 300)]); go([(300, 300)], [(20, 300)])
    assert big_at(page)[0] + big_at(page)[2] >= page.viewport_size["width"] - 1
    page.click("#zoomBack")
    assert big_at(page) == first and not page.is_visible("#zoomBack")


def test_repair_box_stays_on_the_same_spot_when_zooming(open_phone, server, old_image):
    phone = open_phone()
    page = phone.page
    phone.open_first_image()
    page.click("#face")
    page.click("#faceTuck")
    page.wait_for_timeout(200)
    s = page.locator("#faceStage").bounding_box()
    middle = (s["x"] + s["width"] / 2, s["y"] + s["height"] / 2)
    page.mouse.click(*middle)
    def where():
        """框在图上占哪一块（比例），和它在屏幕上多宽。"""
        box, all_ = page.locator("#faceBox").bounding_box(), page.locator("#faceStage").bounding_box()
        return [(box["x"] - all_["x"]) / all_["width"], (box["y"] - all_["y"]) / all_["height"], box["width"] / all_["width"]], box["width"]
    spot, wide = where()
    dot = page.locator("#faceBox i").first.bounding_box()["width"]
    go = fingers(page)
    x, y = middle
    go([(x - 30, y)], [(x - 30, y), (x + 30, y)], [(x - 60, y), (x + 60, y)])   # 第一根手指先落在框里
    spot2, wide2 = where()
    assert spot2 == pytest.approx(spot, abs=0.004), "框住的还是同一块，双指也不会把框拖走"
    assert wide2 / wide == pytest.approx(2, rel=0.06)
    assert page.locator("#faceBox i").first.bounding_box()["width"] == dot, "角上的圆点不跟着变大"
    # 展开选项，格子变小，框还在原处
    page.click("#faceTuck")
    page.wait_for_timeout(200)
    assert where()[0] == pytest.approx(spot, abs=0.004)
    page.click("#faceTuck")
    page.wait_for_timeout(200)
    # 放大后在框外点一下，新框按放大的倍数变小
    s = page.locator("#viewer").bounding_box()
    page.mouse.click(s["x"] + 20, y - 190)
    assert where()[0][2] == pytest.approx(spot[2] / 2, rel=0.1)
    small = where()[0]
    page.click("#zoomBack")
    assert where()[0] == pytest.approx(small, abs=0.004)
    page.click("#faceFixGo")
    phone.wait(lambda: server.prompts)
    crop = next(n["inputs"] for n in server.prompts[-1]["prompt"].values() if n["class_type"] == "ImageCrop")
    assert crop["x"] <= small[0] * 832 + 1 and crop["x"] + crop["width"] >= (small[0] + small[2]) * 832 - 1


def test_mouse_wheel_zooms_at_the_pointer(open_phone, old_image):
    phone = open_phone()
    page = phone.page
    page.set_viewport_size({"width": 1300, "height": 800})
    phone.open_first_image()
    page.wait_for_timeout(200)
    first = big_at(page)
    page.mouse.move(650, 300)
    for _ in range(4):
        page.mouse.wheel(0, -120)
    page.wait_for_timeout(100)
    now = big_at(page)
    k = now[2] / first[2]
    assert k > 2 and (300 - now[1]) / (300 - first[1]) == pytest.approx(k, rel=0.02)
    page.mouse.down()
    page.mouse.move(650, 220, steps=3)
    page.mouse.up()
    assert big_at(page)[1] == pytest.approx(now[1] - 80, abs=2)
    for _ in range(8):
        page.mouse.wheel(0, 120)
    page.wait_for_timeout(100)
    assert big_at(page) == first


# ---------- 右上角的图标 ----------

@pytest.mark.parametrize("width", [360, 393])
def test_top_bar_icons_fit_and_work(open_phone, server, width):
    phone = open_phone()
    page = phone.page
    page.set_viewport_size({"width": width, "height": 780})
    page.evaluate("(() => { const f = document.querySelector('#fresh'); f.hidden = false; f.textContent = '12'; })()")
    bar = page.evaluate("(() => { const n = document.querySelector('#nav'); return [n.scrollWidth, n.clientWidth, Math.max(...[...n.children].filter((b) => b.offsetWidth).map((b) => b.getBoundingClientRect().bottom - b.getBoundingClientRect().top))]; })()")
    assert bar[0] <= bar[1] and bar[2] < 60, "排得下，不换行"
    page.evaluate("window.old = true")
    page.click("#reloadTop")
    page.wait_for_function("!window.old")


def test_hide_icon_turns_into_a_lock_with_a_password(open_phone):
    phone = open_phone()
    page = phone.page
    icon = page.locator("#nav [data-hide]")
    assert icon.get_attribute("aria-label") == "隐藏"
    page.click("#settingsOpen")
    page.click("label:has(#lockOn)")
    for _ in range(2):
        page.keyboard.type("2580")
        page.wait_for_timeout(300)
    if page.is_visible("#lockSkip"):
        page.click("#lockSkip")
    page.click("#settingsClose")
    assert icon.get_attribute("aria-label") == "锁定"
    icon.click()
    page.wait_for_selector("#gate[open]")


# ---------- LoRA 和内置角色混着用 ----------

def choose_builtin(page, card, text):
    card.locator("label", has_text="内置角色").click()
    page.wait_for_timeout(50)
    page.locator("#roles .role input[type=search]").fill(text)
    page.locator("#roles .found button").first.click()


def test_lora_and_builtin_character_in_one_picture(open_phone, server):
    phone = open_phone()
    page = phone.page
    page.select_option("#lora", ALPHA)
    page.click("#roleAdd")
    choose_builtin(page, page.locator("#roles .role"), "2k-tan")
    assert "已选：2k娘" in page.inner_text("#roles") and "2k娘" in page.inner_text("#order")
    assert page.input_value("#character2") == "2k-tan"
    # 内置角色只有名字，要问是男是女，不然人数少算一个
    page.locator("#roleCount button", has_text="女生").click()
    assert page.input_value("#character2") == "1girl, 2k-tan" and not page.locator("#roleCount button").count()
    phone.draw()
    graph = server.prompts[-1]["prompt"].values()
    assert [n["inputs"]["lora_name"] for n in graph if n["class_type"] == "LoraLoader"] == [ALPHA]
    texts = [n["inputs"]["text"] for n in graph if n["class_type"] == "CLIPTextEncode"]
    assert any("2k-tan" in t for t in texts) and any("2girls" in t for t in texts)
    # 存得住，复用也还在
    page.reload()
    page.wait_for_selector("#go:enabled")
    assert "已选：2k娘" in page.inner_text("#roles")


def test_switching_the_source_keeps_both_sides(open_phone):
    phone = open_phone()
    page = phone.page
    page.click("#roleAdd")
    page.select_option("#roles .role select", BRAVO)
    words = page.input_value("#character2")
    choose_builtin(page, page.locator("#roles .role"), "2k-tan")
    page.locator("#roles .from label", has_text="LoRA").click()
    assert page.input_value("#roles .role select") == BRAVO and page.input_value("#character2") == words
    page.locator("#roles .from label", has_text="内置角色").click()
    assert page.input_value("#character2") == "2k-tan" and phone.params()["others"][0]["lora"] == ""


def test_first_character_is_also_asked_when_there_are_several(open_phone):
    phone = open_phone()
    page = phone.page
    page.click("label:has([name=source][value=known])")
    page.fill("#find", "2k-tan")
    page.locator("#found button").first.click()
    assert not page.locator("#roleCount button").count(), "一个人时不用问"
    page.click("#roleAdd")
    page.select_option("#roles .role select", BRAVO)
    page.locator("#roleCount button", has_text="男生").click()
    assert page.input_value("#character") == "1boy, 2k-tan"


def test_turning_the_feature_off_goes_back_to_lora(open_phone):
    phone = open_phone()
    page = phone.page
    page.click("#roleAdd")
    choose_builtin(page, page.locator("#roles .role"), "2k-tan")
    page.click("#settingsOpen")
    page.click("#features label:has(input[value=known])")
    page.click("#settingsClose")
    assert phone.params()["others"][0]["source"] == "lora" and not page.is_visible("#roles .from")
