"""手机上选了“电脑上也删”时，把图放进 Windows 回收站，删错了还能找回来。"""
import asyncio
import ctypes
import logging
import os
from ctypes import wintypes


class _Op(ctypes.Structure):
    _fields_ = [("hwnd", wintypes.HWND), ("func", wintypes.UINT), ("src", wintypes.LPCWSTR), ("dst", wintypes.LPCWSTR),
                ("flags", wintypes.WORD), ("aborted", wintypes.BOOL), ("names", wintypes.LPVOID), ("title", wintypes.LPCWSTR)]


def _recycle(path):
    """放进回收站，不弹窗。系统规定路径后面要跟两个空字符。"""
    src = ctypes.create_unicode_buffer(os.path.abspath(path) + "\0")
    # 3 是删除；0x454 = 可撤销、不确认、不显示进度、不弹错误
    op = _Op(func=3, src=ctypes.cast(src, wintypes.LPCWSTR), flags=0x454)
    code = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    if code or op.aborted:
        raise OSError(f"SHFileOperation {code:#x}")


def _remove(folder, shots, read):
    done, failed = [], []
    for shot in shots:
        name = shot["name"]
        path = os.path.join(folder, name)
        try:
            if os.path.isfile(path):
                # 同名但种子对不上，说明已经是另一张图，不能删
                if (read(path, os.stat(path).st_mtime) or {}).get("seed") != shot.get("seed"):
                    raise OSError("a different image has this name now")
                _recycle(path)
                if os.path.isfile(path):
                    raise OSError("still there")
            done.append(name)
        except Exception as e:
            logging.warning("comfy_mobile: could not delete %s: %s", name, e)
            failed.append(name)
    return {"done": done, "failed": failed}


async def remove(shots, folder, read):
    return await asyncio.to_thread(_remove, folder, shots, read)
