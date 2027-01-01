"""锁定种子时，会出一样的图要提醒，换不换由用户自己点。"""
import pytest

from fake_comfyui import ALPHA, CHECKPOINT

LOCKED = {"ckpt": CHECKPOINT, "lora": ALPHA, "character": "alpha, 1girl", "scene": "street", "negative": "lowres", "seed": 5, "lock": True}


def seeds(server):
    return [x["prompt"]["6"]["inputs"]["seed"] for x in server.prompts]


def count(page, n):
    page.evaluate(f"document.querySelector('input[name=count][value=\"{n}\"]').click()")


def test_unlocked_never_reminds(open_phone, server):
    phone = open_phone(params={**LOCKED, "lock": False})
    phone.draw()
    phone.draw()
    assert len(set(seeds(server))) == 2
    assert phone.page.is_hidden("#same") and phone.page.is_hidden("#renew")


def test_reminder_only_when_the_picture_would_repeat(open_phone, server):
    phone = open_phone(params=LOCKED)
    page = phone.page
    assert page.is_hidden("#same") and page.is_visible("#renew")
    phone.draw()
    assert "会和之前的一样" in page.inner_text("#sameText")
    page.fill("#scene", "beach")        # 改了词，种子一样也是新图
    assert page.is_hidden("#same")
    page.fill("#scene", "street")
    assert page.is_visible("#same")
    phone.draw()                         # 只提醒，不拦着，也不自动换
    assert seeds(server) == [5, 5]
    page.reload()
    page.wait_for_selector("#same", state="visible")


@pytest.mark.parametrize("button", ["#renew", "#sameRenew"])
def test_new_seed_is_optional_and_stays_locked(open_phone, server, button):
    phone = open_phone(params=LOCKED)
    phone.draw()
    phone.page.click(button)
    p = phone.params()
    assert p["seed"] != 5 and p["lock"] and phone.page.is_hidden("#same")
    phone.draw()
    assert seeds(server) == [5, p["seed"]]


def test_several_pictures_count_only_the_repeated_ones(open_phone, server):
    phone = open_phone(params=LOCKED)
    phone.draw()
    count(phone.page, 2)
    assert "其中 1 张" in phone.page.inner_text("#sameText")


def test_reusing_a_picture_reminds_at_once(open_phone, server):
    phone = open_phone(params=LOCKED)
    graph = phone.draw()
    server.save_picture(graph)
    server.images.append({"name": "a.png", "params": server.prompts[-1]["extra_data"]["extra_pnginfo"]["mobile"]})
    phone.page.evaluate("localStorage.removeItem('drawn')")
    phone.page.reload()
    phone.page.wait_for_selector("#go:enabled")
    assert phone.page.is_hidden("#same")
    phone.open_first_image()
    phone.page.click("#reuse")
    phone.page.wait_for_selector("#same", state="visible")


def test_cancelled_pictures_do_not_count(open_phone, server):
    phone = open_phone(params=LOCKED)
    phone.page.click("#go")
    phone.page.wait_for_selector("#same", state="visible")
    phone.page.click("#stop")
    phone.page.wait_for_selector("#same", state="hidden")
