"""文件本身的检查：容易漏掉、漏了又会出错的地方。"""
import json
import re
import shutil
import subprocess

import pytest


def test_offline_list_includes_every_script(extension):
    listed = set(re.findall(r'"([\w-]+)"', re.search(r"\.\.\.\[(.*?)\]\.map\(\(n\) => `js/", (extension / "web/sw.js").read_text(encoding="utf-8"), re.S)[1]))
    assert listed == {p.stem for p in (extension / "web/js").glob("*.js")}, "新增或删掉 js 时，要同步改 web/sw.js 的名单"


def test_features_match_the_page(extension):
    page = (extension / "web/index.html").read_text(encoding="utf-8")
    ids = set(re.findall(r'\{ id: "([\w-]+)"', (extension / "web/js/features.js").read_text(encoding="utf-8")))
    page = re.sub(r"<!--.*?-->", "", page, flags=re.S)
    assert set(re.findall(r'data-needs="([\w-]+)"', page)) <= ids


def test_page_ids_are_unique(extension):
    page = re.sub(r"<!--.*?-->", "", (extension / "web/index.html").read_text(encoding="utf-8"), flags=re.S)
    ids = re.findall(r'\sid="([\w-]+)"', page)
    assert len(ids) == len(set(ids))


def test_version_and_notes(extension):
    info = json.loads((extension / "version.json").read_text(encoding="utf-8"))
    assert re.fullmatch(r"\d+\.\d+\.\d+(-dev)?", info["version"])
    if not info["version"].endswith("-dev"):
        assert info["history"][0]["version"] == info["version"], "发新版要在 history 最前面加一条"


def test_no_secrets_in_git(extension):
    if not shutil.which("git"):
        pytest.skip("没有 git")
    r = subprocess.run(["git", "-c", "safe.directory=*", "ls-files"], cwd=extension, capture_output=True, text=True, encoding="utf-8")
    if r.returncode:
        pytest.skip("不是 git 仓库")
    bad = [f for f in r.stdout.splitlines() if re.search(r"(^|/)(https|push)/|\.(pem|key|crt|safetensors|ckpt|gguf)$", f)]
    assert not bad


def test_batch_files_are_safe_for_every_windows_language(repository):
    for path in [repository / "install.bat", *(repository / "windows").glob("*.bat"), *(repository / "tests").glob("*.bat")]:
        raw = path.read_bytes()
        assert raw.isascii(), f"{path.name} 只能用英文，不然中文系统会乱码"
        assert raw.count(b"\n") == raw.count(b"\r\n"), f"{path.name} 要用 Windows 换行"


def test_powershell_scripts_have_a_bom(repository):
    for path in [*repository.glob("scripts/*.ps1"), *repository.glob("windows/scripts/*.ps1")]:
        assert path.read_bytes().startswith(b"\xef\xbb\xbf"), f"{path.name} 没有 BOM，Windows PowerShell 会读成乱码"


def test_batch_files_point_to_real_scripts(repository):
    for path in (repository / "windows").glob("*.bat"):
        for name in re.findall(r"scripts\\([\w.]+)", path.read_text()):
            assert (repository / "windows/scripts" / name).is_file(), f"{path.name} 找不到 {name}"
