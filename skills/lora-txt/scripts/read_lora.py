"""读 LoRA 文件开头的训练信息，帮着写 txt。只用 Python 自带的东西，不加载模型，也不联网。

  python read_lora.py 文件.safetensors            看训练信息，也可以给 _info.json
  python read_lora.py 文件.safetensors --export   在旁边存一份几 KB 的 _info.json
  python read_lora.py --check 文件.txt            检查写好的 txt
"""
import json
import re
import struct
import sys
from pathlib import Path

# 导出时只留写 txt 用得上的
KEEP = ("ss_output_name", "ss_sd_model_name", "ss_base_model_version", "ss_v2", "ss_tag_frequency", "ss_training_comment",
        "modelspec.architecture", "modelspec.title", "modelspec.description", "modelspec.trigger_phrase", "modelspec.usage_hint")
BIGGEST = 64 * 1024 * 1024


def read(path):
    """返回 (训练信息, 权重的名字)。"""
    path = Path(path)
    if path.suffix.lower() == ".json":
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        return data.get("metadata", data), data.get("keys", [])
    with open(path, "rb") as f:
        head = f.read(8)
        size = struct.unpack("<Q", head)[0] if len(head) == 8 else 0
        if not 2 <= size <= BIGGEST:
            raise ValueError("这不是 safetensors 文件，或者没下载完整")
        raw = f.read(size)
    if len(raw) < size:
        raise ValueError("文件不完整，开头的信息没有读全")
    data = json.loads(raw)
    return data.pop("__metadata__", None) or {}, list(data)


def kind(meta, keys):
    """底模是哪一类。认不出来返回空。"""
    said = " ".join(str(meta.get(k, "")) for k in ("modelspec.architecture", "ss_base_model_version")).lower()
    if "flux" in said:
        return "Flux"
    if "xl" in said:
        return "SDXL"
    if "sd3" in said or "stable-diffusion-3" in said:
        return "SD 3"
    if "stable-diffusion-v" in said or "sd_v" in said:
        return "SD 1.x / 2.x"
    if any(k.startswith("lora_te2_") or "input_blocks_4_1" in k or "input_blocks.4.1" in k for k in keys):
        return "SDXL"
    return ""


def groups(meta):
    raw = meta.get("ss_tag_frequency") or "{}"
    try:
        data = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        return {}
    found = {}
    for name, tags in (data or {}).items():
        merged = {}
        for tag, n in tags.items():
            tag = tag.strip()
            if tag:
                merged[tag] = merged.get(tag, 0) + int(n)
        if merged:
            found[name] = merged
    return found


def report(path):
    meta, keys = read(path)
    base = kind(meta, keys)
    lines = [f"文件：{Path(path).name}", f"底模类型：{base or '认不出来'}"]
    if base and base != "SDXL":
        lines.append("注意：不是 SDXL 系，「出图」用不了")
    for key, name in (("ss_output_name", "训练时的名字"), ("modelspec.title", "标题"), ("ss_sd_model_name", "训练用的底模"),
                      ("modelspec.trigger_phrase", "作者写的触发词"), ("modelspec.usage_hint", "作者写的用法"),
                      ("modelspec.description", "作者的说明"), ("ss_training_comment", "作者的备注")):
        value = str(meta.get(key) or "").strip()
        if value and value != "None":
            lines.append(f"{name}：{value[:500]}")
    found = groups(meta)
    if not found:
        return "\n".join([*lines, "", "没有标签信息。请看下载页上作者写的触发词，不要编。"])
    shares = {g: {t: n / max(tags.values()) for t, n in tags.items()} for g, tags in found.items()}
    for g, tags in shares.items():
        ranked = sorted(tags.items(), key=lambda x: -x[1])
        lines += ["", f"== {g}（{len(tags)} 种标签，百分比是跟最多的那个比）"]
        for title, low, high in (("几乎都有", .9, 9), ("一半以上", .5, .9), ("两成以上", .2, .5)):
            some = [f"{t} {n:.0%}" for t, n in ranked if low <= n < high]
            if some:
                lines.append(f"{title}：{', '.join(some)}")
    if len(shares) > 1:
        common = set.intersection(*({t for t, n in tags.items() if n >= .2} for tags in shares.values()))
        lines += ["", f"每组都有的：{', '.join(sorted(common)) or '没有'}"]
    return "\n".join(lines)


def export(path):
    path = Path(path)
    meta, keys = read(path)
    small = {"file": path.name, "metadata": {k: meta[k] for k in KEEP if k in meta}, "keys": keys[:1] + [k for k in keys if k.startswith("lora_te2_")][:1]}
    tags = groups(meta)
    if tags:
        small["metadata"]["ss_tag_frequency"] = tags
    out = path.with_name(f"{path.stem}_info.json")
    out.write_text(json.dumps(small, ensure_ascii=False, indent=1), encoding="utf-8")
    return out


LINE = re.compile(r"^(名称|触发词|特征词|强度|不要)：(.*)$")


def check(path):
    """返回有问题的地方，没有就是空的。"""
    path, wrong = Path(path), []
    raw = path.read_bytes()
    if len(raw) > 20 * 1024:
        wrong.append("超过 20 KB，页面不会读")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return [*wrong, "不是 UTF-8 编码"]
    parts, now = [("", {})], None
    for i, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        if section := re.fullmatch(r"\[([^\[\]]+)\]", line):
            if section[1] in [name for name, _ in parts]:
                wrong.append(f"第 {i} 行：[{section[1]}] 写了两次")
            parts.append((section[1], {}))
            continue
        m = LINE.match(line)
        if not m:
            wrong.append(f"第 {i} 行看不懂：{line[:40]}")
            continue
        key, value = m[1], m[2].strip()
        now = parts[-1][1]
        if key in now:
            wrong.append(f"第 {i} 行：同一段里写了两次 {key}")
        now[key] = value
        if key == "名称":
            if len(parts) > 1:
                wrong.append(f"第 {i} 行：名称要写在最上面，所有 [ ] 之前")
            if not 0 < len(value) <= 30:
                wrong.append("名称要有 1 到 30 个字")
        elif key == "强度":
            if not re.fullmatch(r"\d(\.\d+)?", value) or float(value) > 1.2:
                wrong.append(f"第 {i} 行：强度要在 0 到 1.2 之间")
        else:
            # (词:1.2) 是加重的写法，可以用
            if re.search(r"(?<!\\)[()]", re.sub(r"(?<!\\)\((?:[^()\\]|\\.)+:\d(?:\.\d+)?\)", "", value)):
                wrong.append(f"第 {i} 行：名字里的括号要写成 \\( 和 \\)")
            if "，" in value or "、" in value:
                wrong.append(f"第 {i} 行：词之间用英文逗号")
            words = [w.strip().lower() for w in value.split(",")]
            if "" in words:
                wrong.append(f"第 {i} 行：多了一个逗号，或者没写内容")
            if twice := sorted({w for w in words if w and words.count(w) > 1}):
                wrong.append(f"第 {i} 行：重复的词 {', '.join(twice)}")
    if not parts[0][1].get("名称"):
        wrong.append("没写名称")
    sets = parts[1:] or parts
    for name, now in sets:
        where = f"[{name}] " if name else ""
        for key in ("触发词", "特征词", "强度"):
            if not now.get(key):
                wrong.append(f"{where}没写{key}")
        mine = {w.strip().lower() for k in ("触发词", "特征词") for w in now.get(k, "").split(",")}
        if both := sorted({w.strip().lower() for w in now.get("不要", "").split(",")} & mine - {""}):
            wrong.append(f"{where}又要又不要：{', '.join(both)}")
    return wrong


def main(args):
    sys.stdout.reconfigure(encoding="utf-8")
    files = [a for a in args if not a.startswith("--")]
    if not files:
        print(__doc__)
        return 2
    bad = 0
    for i, f in enumerate(files):
        try:
            if "--check" in args:
                wrong = check(f)
                bad += bool(wrong)
                print(f"{Path(f).name}：" + ("没问题" if not wrong else "\n  " + "\n  ".join(wrong)))
            elif "--export" in args:
                print(f"已生成 {export(f)}")
            else:
                print(("\n\n" if i else "") + report(f))
        except (OSError, ValueError) as e:
            bad += 1
            print(f"{Path(f).name}：读不了，{e}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
