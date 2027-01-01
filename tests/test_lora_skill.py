"""写 LoRA txt 的 skill：读得出训练信息，检查得出毛病，例子要跟页面认的格式一致。"""
import importlib.util
import json
import re
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

SKILL = Path(__file__).parent.parent / "skills" / "lora-txt"
if not SKILL.is_dir():
    pytest.skip("这份代码里没有 skill", allow_module_level=True)

TAGS = {"6_foo casual": {"foo": 12, "foo casual": 12, "1girl": 12, " white dress": 10, "Smile": 4, "smile": 3, "rare": 1},
        "6_foo_(game)": {"foo": 9, "foo_(game)": 9, "1girl": 9, "swimsuit": 9, "中文": 2}}


@pytest.fixture(scope="module")
def tool():
    spec = importlib.util.spec_from_file_location("read_lora", SKILL / "scripts" / "read_lora.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def lora(path, meta, keys=("lora_unet_input_blocks_4_1_proj_in.alpha",)):
    head = json.dumps({"__metadata__": meta, **{k: {"dtype": "F16", "shape": [1], "data_offsets": [0, 2]} for k in keys}}).encode()
    path.write_bytes(struct.pack("<Q", len(head)) + head + b"\0\0")
    return path


@pytest.fixture
def sample(tmp_path):
    return lora(tmp_path / "示例 [v1] & 'foo'.safetensors", {"ss_output_name": "foo_v1", "ss_base_model_version": "sdxl_base_v1-0", "ss_tag_frequency": json.dumps(TAGS),
                                                    "ss_dataset_dirs": "C:/Users/someone/private"})


def test_report_lists_tags_of_every_outfit(tool, sample):
    text = tool.report(sample)
    assert "SDXL" in text and "foo casual 100%" in text and "white dress 83%" in text and "swimsuit 100%" in text
    assert "rare" not in text and "每组都有的：1girl, foo" in text


@pytest.mark.parametrize("how", ["python", "powershell"])
def test_exported_info_is_small_and_reads_the_same(tool, sample, how):
    if how == "python":
        out = tool.export(sample)
    else:
        shell = shutil.which("powershell") or shutil.which("pwsh")
        if not shell:
            pytest.skip("没有 PowerShell")
        r = subprocess.run([shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SKILL / "scripts" / "export_info.ps1"), str(sample)], capture_output=True)
        out = sample.with_name(f"{sample.stem}_info.json")
        assert r.returncode == 0, r.stdout + r.stderr
    assert tool.report(out).splitlines()[1:] == tool.report(sample).splitlines()[1:]
    assert "private" not in out.read_text(encoding="utf-8"), "作者电脑上的路径不用带出来"


def test_weights_are_allowed_but_names_with_brackets_need_a_backslash(tool, tmp_path):
    for words, fine in (("foo, (black hair:1.2)", True), (r"foo_\(game\)", True), (r"(foo \(game\):1.1)", True), ("foo_(game)", False)):
        (tmp_path / "a.txt").write_text(f"名称：甲\n触发词：{words}\n特征词：1girl\n强度：0.8\n", encoding="utf-8")
        assert (tool.check(tmp_path / "a.txt") == []) == fine, words


def test_other_models_and_missing_tags_are_pointed_out(tool, tmp_path):
    assert "用不了" in tool.report(lora(tmp_path / "a.safetensors", {"ss_base_model_version": "sd_v1"}))
    assert "没有标签信息" in tool.report(lora(tmp_path / "b.safetensors", {}))
    (tmp_path / "c.safetensors").write_bytes(b"<html>not found</html>")
    with pytest.raises(ValueError):
        tool.report(tmp_path / "c.safetensors")


def example():
    return next(b for b in re.findall(r"```\n(.*?)```", (SKILL / "SKILL.md").read_text(encoding="utf-8"), re.S) if b.startswith("名称："))


def test_the_example_is_what_the_page_reads(tool, tmp_path, open_phone):
    (tmp_path / "a.txt").write_text(example(), encoding="utf-8")
    assert tool.check(tmp_path / "a.txt") == []
    page = open_phone(everything=False).page
    title, note = page.evaluate("async (t) => { const w = await import('/m/js/workflow.js'); return [w.noteTitle(t), w.parseNote(t)]; }", example())
    assert title == "示例角色"
    assert [s["name"] for s in note["sets"]] == ["校服", "礼服 晚会", "换装 留头饰", "彻底换装"]
    assert note["sets"][0]["words"].startswith("example_girl, example_girl school, 1girl") and note["sets"][2]["strength"] == 0.75


@pytest.mark.parametrize("old, new, says", [
    ("名称：示例角色\n", "", "没写名称"),
    ("example_girl school", "foo (game)", "括号"),
    ("强度：0.8\n\n[礼服", "强度：8\n\n[礼服", "强度要在"),
    ("1girl, solo, long hair, black hair, blue eyes, hair ribbon\n", "1girl，solo\n", "英文逗号"),
    ("[彻底换装]", "[校服]", "写了两次"),
    ("hair ribbon, hair flower\n", "hair ribbon, blue eyes\n", "又要又不要"),
])
def test_check_finds_mistakes(tool, tmp_path, old, new, says):
    assert example().count(old) == 1
    (tmp_path / "a.txt").write_text(example().replace(old, new), encoding="utf-8")
    assert any(says in w for w in tool.check(tmp_path / "a.txt"))
