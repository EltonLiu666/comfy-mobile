"""断线之后多快能发现、多快能连回来。"""
import time

import pytest


@pytest.fixture
def phone(open_phone):
    p = open_phone(everything=False)
    p.offline = lambda: p.page.is_visible("#reconnect")
    return p


def took(phone, ready, seconds=15):
    start = time.monotonic()
    phone.wait(ready, seconds)
    return time.monotonic() - start


def test_healthy_connection_is_kept(phone, server):
    for _ in range(3):
        phone.come_back()
        phone.page.wait_for_timeout(700)
    assert server.connections == 1, "没断就不该重新连"


def test_short_cut_is_repaired_without_a_message(phone, server):
    server.cut()
    assert took(phone, lambda: server.connections == 2) < 1.5
    phone.page.wait_for_timeout(1500)
    assert not phone.offline()


def test_dead_connection_is_noticed_when_the_page_returns(phone, server):
    """最常见的情况：手机锁屏回来，浏览器以为还连着，其实收不到东西了。"""
    server.forget_phone()
    phone.come_back()
    assert took(phone, lambda: server.connections == 2) < 2.5


def test_dead_connection_is_noticed_while_looking_at_the_page(phone, server):
    server.forget_phone()
    assert took(phone, lambda: server.connections == 2) < 13


def test_old_extension_reconnects_after_sleep_but_not_all_the_time(phone, server):
    server.old = True
    phone.page.wait_for_timeout(11000)
    assert server.connections == 1
    phone.come_back()
    assert took(phone, lambda: server.connections == 2) < 1.5


def test_stuck_connection_attempt_is_replaced(phone, server):
    server.deaf = True
    server.cut()
    assert took(phone, lambda: server.connections >= 3) < 5
    server.deaf = False
    phone.wait(lambda: not phone.offline(), 10)


def test_computer_off_then_on(phone, server):
    server.refuse = True
    server.cut()
    assert took(phone, phone.offline) < 3
    assert "连不上电脑" in phone.page.inner_text("#status") and phone.page.is_hidden("#tasksOpen")
    phone.page.wait_for_timeout(4000)
    server.refuse = False
    assert took(phone, lambda: not phone.offline()) < 3


def test_reconnect_button_does_not_wait(phone, server):
    server.refuse = True
    server.cut()
    phone.wait(phone.offline)
    phone.page.wait_for_timeout(4500)
    server.refuse = False
    before = server.connections
    phone.page.click("#reconnect")
    assert took(phone, lambda: server.connections > before) < 0.6
    phone.wait(lambda: not phone.offline(), 2)


def test_image_finished_during_a_cut_still_shows_up(phone, server):
    phone.page.click("#go")
    phone.wait(lambda: server.running)
    server.forget_phone()
    server.finish_all()
    phone.come_back()
    phone.page.wait_for_selector("#stop", state="hidden")
