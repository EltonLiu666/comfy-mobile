"""跑全部测试：python tests/run.py，后面可以加 pytest 的参数，比如 -k repair。

需要的包装在 tests/.packages 里，不会动到 ComfyUI 自带的 Python。
Windows 上直接用系统自带的 Edge，不用另外下载浏览器。
"""
import importlib
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PACKAGES = os.path.join(HERE, ".packages")
sys.path[:0] = [HERE, PACKAGES]
sys.dont_write_bytecode = True


def install():
    try:
        import aiohttp, certifi, playwright, pytest  # noqa: E401, F401
        return
    except ImportError:
        print("第一次运行，正在安装测试用的包……")
    subprocess.check_call([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check",
                           "--target", PACKAGES, "-r", os.path.join(HERE, "requirements.txt")])
    importlib.invalidate_caches()   # 刚装好的包，不刷新会找不到


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")   # 英文 Windows 默认打印不了中文
    install()
    import pytest
    sys.exit(pytest.main(["-q", "-p", "no:cacheprovider", "--rootdir", HERE, HERE, *sys.argv[1:]]))
