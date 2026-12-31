"""安装脚本：用假的下载服务器和假的显卡，把安装从头到尾跑一遍。不联网，不需要 Windows。"""
import hashlib
import http.server
import io
import os
import shutil
import subprocess
import sys
import tarfile
import threading

import pytest

PWSH = shutil.which("pwsh")
pytestmark = pytest.mark.skipif(not PWSH or sys.platform == "win32", reason="需要 Linux 上的 PowerShell")

CARD = "NVIDIA GeForce RTX 3050 Laptop GPU, 4096, 591.44"
PORTABLE, LEGACY = "ComfyUI_windows_portable_nvidia.7z", "ComfyUI_windows_portable_nvidia_cu126.7z"
DEFAULT_MODEL = "Illustrious-XL-v0.1.safetensors"
LINK = "https://huggingface.co/someone/some.model/"
EXTRACT = b'#!/bin/bash\nout="${3#-o}"; mkdir -p "$out"; tar xf "$2" -C "$out"\n'   # 假的 7zr.exe


def portable_package():
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w") as t:
        for name in ("ComfyUI/main.py", "python_embeded/python.exe", "ComfyUI/custom_nodes/x.py",
                     "ComfyUI/models/checkpoints/put_here", "ComfyUI/models/loras/put_here"):
            item = tarfile.TarInfo("ComfyUI_windows_portable/" + name)
            item.size = 1
            t.addfile(item, io.BytesIO(b"x"))
    return raw.getvalue()


class Downloads(http.server.BaseHTTPRequestHandler):
    files, cuts, corrupt = {}, 0, 0

    def log_message(self, *args):
        pass

    def do_HEAD(self):
        name = self.path.split("/")[-1]
        status = {"gated.safetensors": 401, "missing.safetensors": 404}.get(name, 302)
        self.send_response(status)
        if status == 302:
            self.send_header("X-Linked-Size", "2300000000" if "base" in name else "90000")
            self.send_header("X-Linked-Etag", f'"{hashlib.sha256(self.files[name]).hexdigest()}"')
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        data = self.files[self.path.split("/")[-1]]
        asked = self.headers.get("Range")
        start = int(asked[6:-1]) if asked else 0
        if start >= len(data):
            self.send_response(416)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if Downloads.corrupt:
            Downloads.corrupt -= 1
            data = b"z" * len(data)
        self.send_response(206 if start else 200)
        self.send_header("Content-Length", str(len(data) - start))
        if start:
            self.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
        self.end_headers()
        if Downloads.cuts:
            Downloads.cuts -= 1
            self.wfile.write(data[start:start + len(data) // 3])
            self.connection.close()
            return
        self.wfile.write(data[start:])


@pytest.fixture
def installer(repository, tmp_path):
    package, model = portable_package(), os.urandom(300_000)
    Downloads.files = {PORTABLE: package, LEGACY: package + b"\0" * 512, "7zr.exe": EXTRACT, DEFAULT_MODEL: model,
                       "my%20base.safetensors": model + b"1", "girl.safetensors": model[:90000]}
    Downloads.cuts = Downloads.corrupt = 0
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Downloads)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield Installer(repository, tmp_path, server.server_address[1])
    server.shutdown()


class Installer:
    def __init__(self, repository, folder, port):
        self.source, self.target, self.tools = folder / "source", folder / "installed", folder / "tools"
        shutil.copytree(repository, self.source, ignore=shutil.ignore_patterns(".git", ".packages", "tests"))
        self.tools.mkdir()
        self.tool("curl.exe", 'a=(); for x in "$@"; do case "$x" in https://*) x="http://127.0.0.1:%d/$(basename "$x")";; esac; '
                              'a+=("$x"); done; exec curl --noproxy 127.0.0.1 -sS "${a[@]}"' % port)
        self.card(CARD)
        script = self.source / "scripts/install.ps1"
        text = script.read_text(encoding="utf-8-sig")
        # 校验值换成假文件的；7zr.exe 是 bash 写的；重试不用真的等
        for line in text.splitlines():
            for name, data in Downloads.files.items():
                if name in line and "Hash = '" in line:
                    old = line.split("Hash = '")[1][:64]
                    text = text.replace(old, hashlib.sha256(data).hexdigest())
            if line.startswith("    Hash = '"):
                text = text.replace(line, f"    Hash = '{hashlib.sha256(Downloads.files[DEFAULT_MODEL]).hexdigest()}'")
        for a, b in (("& $program x $archive", "& bash $program x $archive"), ("-Seconds 5", "-Seconds 0"), ("-Seconds 3", "-Seconds 0")):
            assert a in text
            text = text.replace(a, b)
        script.write_text(text, encoding="utf-8-sig")
        self.script = script

    def tool(self, name, code):
        path = self.tools / name
        path.write_text("#!/bin/bash\n" + code + "\n")
        path.chmod(0o755)

    def card(self, text):
        self.tool("nvidia-smi.exe", f'echo "{text}"')

    def run(self, answers=None):
        defaults = [] if answers else ["-UseDefaults"]
        r = subprocess.run([PWSH, "-NoProfile", "-File", self.script, "-InstallPath", self.target, *defaults],
                           capture_output=True, text=True, input="\n".join(answers or []) + "\n", timeout=120,
                           env={**os.environ, "PATH": f"{self.tools}:{os.environ['PATH']}", "COMFY_TEST": "1",
                                "DOTNET_SYSTEM_GLOBALIZATION_INVARIANT": "1", "HOME": str(self.tools)})
        return r.returncode, r.stdout

    def models(self, kind):
        folder = self.target / "ComfyUI_windows_portable/ComfyUI/models" / kind
        return sorted(p.name for p in folder.iterdir() if p.name != "put_here")


def test_install_from_nothing(installer):
    code, output = installer.run()
    assert code == 0 and "安装完成" in output, output
    names = {p.name for p in installer.target.iterdir()}
    assert names == {"ComfyUI_windows_portable", "scripts", "start_comfyui.bat", "show_phone_address.bat",
                     "enable_autostart.bat", "disable_autostart.bat", "setup_https.bat"}
    assert installer.models("checkpoints") == [DEFAULT_MODEL]
    assert "--lowvram" in (installer.target / "start_comfyui.bat").read_text()


def test_running_again_keeps_keys_and_replaces_old_names(installer):
    installer.run()
    key = installer.target / "ComfyUI_windows_portable/ComfyUI/custom_nodes/comfy_mobile/https/key.pem"
    key.parent.mkdir()
    key.write_text("SECRET")
    for name in ("Autostart_ON.bat", "Phone_Address.bat", "make_https.py"):
        (installer.target / name).write_text("old")
    code, output = installer.run()
    assert code == 0 and "已安装，跳过" in output
    assert key.read_text() == "SECRET"
    assert not {"Autostart_ON.bat", "Phone_Address.bat", "make_https.py"} & {p.name for p in installer.target.iterdir()}


def test_large_memory_cards_do_not_use_lowvram(installer):
    installer.card("NVIDIA GeForce RTX 4070, 12282, 591.44")
    installer.run()
    assert "--lowvram" not in (installer.target / "start_comfyui.bat").read_text()


def test_interrupted_downloads_continue(installer):
    Downloads.cuts = 2
    assert installer.run()[0] == 0


def test_corrupt_downloads_are_never_used(installer):
    Downloads.corrupt = 99
    code, output = installer.run()
    assert code == 1 and "校验未通过" in output
    assert not (installer.target / "ComfyUI_windows_portable").exists()


@pytest.mark.parametrize("card, message", [("NVIDIA GeForce RTX 3060, 12288, 537.13", "驱动版本过低"), ("", "未检测到")])
def test_unsuitable_computers_are_told_why(installer, card, message):
    if card:
        installer.card(card)
    else:
        installer.tool("nvidia-smi.exe", "exit 1")
    code, output = installer.run()
    assert code == 1 and message in output


def test_older_cards_get_the_older_package(installer):
    installer.card("NVIDIA GeForce GTX 1060 6GB, 6144, 566.36")
    del Downloads.files[PORTABLE]
    assert installer.run()[0] == 0


def test_models_in_the_folder_are_sorted_by_size(installer):
    with open(installer.source / "models/朋友 (底模).safetensors", "wb") as f:
        f.truncate(2 * 10**9)
    (installer.source / "models/girl [v1].safetensors").write_bytes(b"x")
    (installer.source / "models/girl [v1].txt").write_text("x")
    assert installer.run()[0] == 0
    assert installer.models("checkpoints") == ["朋友 (底模).safetensors"]
    assert installer.models("loras") == ["girl [v1].safetensors", "girl [v1].txt"]


def test_pasted_links(installer):
    bad = ["https://huggingface.co/a/b", "http://evil.com/x.safetensors", LINK + "blob/main/gated.safetensors", LINK + "blob/main/missing.safetensors"]
    good = [LINK + "resolve/main/girl.safetensors", LINK + "blob/main/sub/my%20base.safetensors?download=true"]
    code, output = installer.run([line for link in bad + good for line in ("y", link)])
    assert code == 0, output
    assert installer.models("checkpoints") == ["my base.safetensors"] and installer.models("loras") == ["girl.safetensors"]


def test_skipping_the_model(installer):
    code, output = installer.run(["n"])
    assert code == 0 and "已跳过" in output and installer.models("checkpoints") == []


def test_function_names_use_approved_verbs(repository):
    code = ("$ast = [Management.Automation.Language.Parser]::ParseFile($args[0], [ref]$null, [ref]$null); $verbs = (Get-Verb).Verb; "
            "$ast.FindAll({ $args[0] -is [Management.Automation.Language.FunctionDefinitionAst] }, $true) | "
            "Where-Object { $_.Name.Split('-')[0] -notin $verbs } | ForEach-Object Name")
    for path in repository.glob("scripts/*.ps1"):
        r = subprocess.run([PWSH, "-NoProfile", "-Command", f"& {{ {code} }} '{path}'"], capture_output=True, text=True)
        assert r.returncode == 0 and not r.stdout.strip(), r.stdout + r.stderr
