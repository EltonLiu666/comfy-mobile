"""给“画面”补细节：光线、构图、背景这类标签。

用的是 TIPO-500M，专门写 Danbooru 标签的小模型，只用处理器跑，不占显存。
第一次用时从 Hugging Face 下载到 models/tipo，约 2 GB。之后全在本机，不联网。
"""
import asyncio
import gc
import json
import logging
import os
import re
import threading
import time

from aiohttp import web

import folder_paths

REPO = "KBlueLeaf/TIPO-500M-ft"
FILES = ["config.json", "tokenizer.model", "added_tokens.json", "model.safetensors"]
SIZE = 2031  # MB，算下载进度用
HERE = os.path.join(folder_paths.models_dir, "tipo", REPO.split("/")[1])
DONE = os.path.join(HERE, "done")  # 全部下完才有这个文件
IDLE = 600  # 多久不用就把内存还回去，秒
SHOW = 12  # 一次给几个

# ---------- 哪些词不要 ----------

QUALITY = {"masterpiece", "best quality", "great quality", "good quality", "amazing quality", "very aesthetic", "aesthetic",
           "absurdres", "highres", "newest", "recent"}
# 每组只能有一个，画面里写过的就不再补同组的
GROUPS = [
    {"upper body", "full body", "cowboy shot", "portrait", "close-up", "lower body", "wide shot", "very wide shot"},
    {"sitting", "standing", "lying", "on back", "on side", "on stomach", "kneeling", "squatting", "walking", "running", "jumping"},
    {"day", "night", "sunset", "sunrise", "dusk", "dawn", "evening", "twilight"},
    {"indoors", "outdoors"},
    {"open mouth", "closed mouth", "parted lips"},
    {"from above", "from below", "from side", "from behind"},
    {"looking at viewer", "looking back", "looking away", "looking to the side", "looking up", "looking down", "looking ahead"},
]
BAN = re.compile("|".join([
    # 人数和长相由角色词定
    r"^\d\+?(girl|boy|other)s?$", r"^(solo|multiple|male focus|female focus|looking at another|solo focus)", r"(?<!floating )\b(hair|bangs|ponytail|twintails|braids?|ahoge|sidelocks|hairband|hairclip)\b",
    r"^(?!closed|half-closed|one eye|narrowed).*\b(eyes|pupils|heterochromia|eyelashes)\b", r"\b(ears?|tail|horns?|halo|wings|skin|freckles|mole|scar|tattoo|fang|makeup|lipstick|eyeshadow|nails?)\b",
    # 衣服也由角色词定
    r"\b(dress|clothes|clothing|outfit|costume|uniform|armou?r|bodysuit|leotard|kimono|robe|suit|shirt|blouse|sweater|hoodie|jacket|coat|cape|cloak|vest|top|corset|skirt|shorts|pants|jeans|legwear|thighhighs?|pantyhose|stockings|socks?|kneehighs|leggings|straps?|gloves?|sleeves?|sleeveless|collar|collared|choker|turtleneck|necktie|bowtie|ribbon|bow|scarf|belt|apron|hat|cap|beret|crown|tiara|veil|footwear|boots?|shoes?|heels|sandals|barefoot|swimsuit|bikini|bare (shoulders|arms|legs|back)|jewelry|earrings?|necklace|bracelet|ring|glasses|eyewear|mask|buttons?|frills?|lace|zipper|pocket|off.shoulder|midriff|fur trim|detached|cardigan|serafuku|bag|gem|brooch)\b",
    # 图上的字、水印和网站自己的标记
    r"text|watermark|signature|artist|username|logo|dated|speech|comic|koma|border|web address|character name|cover|commentary|commission|request|translat|copyright|alternate|official|cosplay|parody|spoiler|virtual youtuber|twitter|pixiv|patreon|score_|source_|quality|aesthetic|highres|absurdres|resolution|aspect|bad |jpeg|lowres|animated|video|md5|revision",
    r"\b(simple|white|grey|gr[ae]y|black|transparent|two-tone|gradient|monochrome|greyscale) ?(background)?$|sketch|lineart|chibi",
    # 不管开没开都不要：未成年、血腥、打码
    r"loli|shota|lolicon|\bchild|toddler|aged down|blood|gore|censor|mosaic",
]), re.I)

# 只补日常向的：“成人内容”关着时才挡
SFW_ONLY = re.compile(
    r"nsfw|explicit|sensitive|questionable|nude|naked|nipple|areola|pussy|penis|sex|topless|bottomless|upskirt|pant(y|ies)|underwear|\bbra\b|lingerie|cameltoe|bondage|breast|cleavage|\bass\b|crotch|groin|thigh|navel|spread legs|cum\b|grop|lick|saliva|drool|arous|orgasm|see-through|wet|sideboob",
    re.I)
# 输入里已经有这些，才按成人向去补，免得日常提示词被补成露骨的
ADULT = re.compile(
    r"\b(nsfw|nude|naked|completely nude|sex|vaginal|anal|penis|pussy|nipples?|topless|bottomless|hetero|cum|breasts?|cleavage|ahegao|cowgirl position|missionary|doggystyle|girl on top)\b",
    re.I)
# 成人内容开着时，这些姿势一组只能有一个
POSITIONS = {"cowgirl position", "reverse cowgirl position", "missionary", "doggystyle", "standing sex", "sex from behind",
             "girl on top", "spooning", "mating press", "upright straddle", "reverse upright straddle", "suspended congress", "full nelson"}


def clean(text):
    """去掉加重用的括号和数字，只留标签。"""
    text = re.sub(r"<[^>]*>", " ", str(text or ""))
    text = re.sub(r"(?<!\\)[()\[\]{}]", " ", re.sub(r":\s*[\d.]+\s*(?=\)|\]|,|$)", "", text))
    text = text.replace("\\", "").replace("|", " ").replace(":", " ")
    tags = [re.sub(r"\s+", " ", t.replace("_", " ")).strip().lower() for t in re.split(r"[,，\n]+", text)]
    return list(dict.fromkeys(t for t in tags if t))[:80]


def build(tags, nsfw=False):
    quality = [t for t in tags if t in QUALITY]
    people = [t for t in tags if re.match(r"\d\+?(girl|boy|other)s?$", t)]
    rest = [t for t in tags if t not in quality and t not in people]
    # 开了成人内容、而且输入里本来就有成人向的词，才让模型按 explicit 补；否则还是 safe
    rating = "nsfw, explicit" if nsfw and any(ADULT.search(t) for t in tags) else "safe"
    head = f"rating: {rating}\n" + (f"quality: {', '.join(quality)}\n" if quality else "")
    return f"{head}target: <|long|>\ntag: {', '.join(people + rest)}"


def pick(line, have, nsfw=False):
    """模型写的一行里，挑出能用的新词。"""
    out = []
    for t in line.split(","):
        t = re.sub(r"\s+", " ", re.sub(r"<[^>]*>", "", t)).strip().lower()
        if not 2 < len(t) <= 40 or t in have or t in out or BAN.search(t) or (not nsfw and SFW_ONLY.search(t)):
            continue
        if not re.fullmatch(r"[a-z0-9 '()!?/.&+-]+", t):
            continue
        groups = [*GROUPS, POSITIONS] if nsfw else GROUPS
        if any(t in g and g & {*have, *out} for g in groups):
            continue
        out.append(t)
    return out


# ---------- 模型 ----------

class Words:
    """分词。transformers 自带的那个要另装 protobuf，这里直接用 sentencepiece 读词表。"""

    def __init__(self, folder):
        from sentencepiece import SentencePieceProcessor
        self.sp = SentencePieceProcessor(model_file=os.path.join(folder, "tokenizer.model"))
        with open(os.path.join(folder, "added_tokens.json"), encoding="utf-8") as f:
            self.marks = json.load(f)  # <|long|> 这类特殊标记
        self.newline = self.sp.piece_to_id("<0x0A>")
        self.stop = {self.sp.eos_id(), self.newline}

    def encode(self, text):
        ids = [self.sp.bos_id()]
        parts = re.split("(" + "|".join(map(re.escape, self.marks)) + ")", text)
        for i, part in enumerate(parts):
            if part in self.marks:
                ids.append(self.marks[part])
            elif part and not i:
                ids += self.sp.encode(part)
            elif part:  # 接在标记后面的不能多出一个空格，垫一个字再去掉
                ids += self.sp.encode("a" + part)[len(self.sp.encode("a")):]
        return ids

    def last_line(self, ids):
        """最后一行。标签都在这一行里。"""
        if self.newline in ids:
            ids = ids[len(ids) - ids[::-1].index(self.newline):]
        return self.sp.decode([i for i in ids if i < self.sp.vocab_size()])


_lock = threading.Lock()
_loaded = None  # (分词器, 模型)


def _load():
    global _loaded
    if _loaded is None:
        import torch
        from transformers import LlamaForCausalLM
        tok = Words(HERE)
        model = LlamaForCausalLM.from_pretrained(HERE, dtype=torch.float32, local_files_only=True, use_safetensors=True)
        _loaded = tok, model.eval().requires_grad_(False)
    return _loaded


def _unload():
    global _loaded
    with _lock:
        _loaded = None
    gc.collect()


def _write(prompt, seed, enough=lambda line: False, limit=300, temperature=0.5, top_p=0.95, top_k=60, min_p=0.1, penalty=1.17):
    """接着往下写，写完标签那一行，或者够用了就停。随机数用自己的，不碰出图那边的种子。"""
    import torch
    tok, model = _load()
    dice = torch.Generator().manual_seed(seed)
    ids = torch.tensor([tok.encode(prompt)])
    past, step = None, ids

    def line():
        return tok.last_line(ids[0].tolist()).removeprefix("tag:")

    with torch.inference_mode():
        for n in range(limit):
            r = model(input_ids=step, past_key_values=past, use_cache=True, logits_to_keep=1)
            past, logits = r.past_key_values, r.logits[0, -1].float()
            seen = ids[0].unique()
            s = logits[seen]
            logits[seen] = torch.where(s < 0, s * penalty, s / penalty)
            p, order = torch.softmax(logits / temperature, -1).topk(top_k)
            p = torch.where((p.cumsum(-1) - p < top_p) & (p >= p[0] * min_p), p, 0)
            step = order[torch.multinomial(p, 1, generator=dice)].view(1, 1)
            if step.item() in tok.stop:
                break
            ids = torch.cat([ids, step], 1)
            # 最后一个词可能还没写完，不算
            if n % 8 == 7 and enough(line().rpartition(",")[0]):
                return line().rpartition(",")[0]
    return line()


def _suggest(tags, seed, nsfw=False):
    out = []
    with _lock:
        begun = time.monotonic()
        for i in range(3):  # 被挡掉的太多就再写一遍，但别让人等太久
            have = [*tags, *out]
            out += pick(_write(build(tags, nsfw), seed + i, lambda line: len(out) + len(pick(line, have, nsfw)) >= SHOW), have, nsfw)
            if len(out) >= SHOW // 2 or time.monotonic() - begun > 15:
                break
    # ComfyUI 里普通括号是加重，要写成 \( \)
    return [re.sub(r"([()])", r"\\\1", t) for t in out[:SHOW]]


# ---------- 下载 ----------

_download = None
_timer = None


def _fetch():
    from huggingface_hub import snapshot_download
    snapshot_download(REPO, allow_patterns=FILES, local_dir=HERE)
    missing = [f for f in FILES if not os.path.isfile(os.path.join(HERE, f))]
    if missing:
        raise RuntimeError(f"missing {missing}")
    open(DONE, "w").close()


def _have_mb():
    total = 0
    for folder, _, names in os.walk(HERE):
        for n in names:
            try:
                total += os.path.getsize(os.path.join(folder, n))
            except OSError:
                pass
    return min(round(total / 1e6), SIZE)


def _ready():
    """下好了返回 None，没下好返回要告诉手机的话。"""
    global _download
    if os.path.isfile(DONE):
        return None
    if _download and _download.done():
        error, _download = _download.exception(), None
        if error:
            logging.warning("comfy_mobile: TIPO download failed: %s", error)
            return {"state": "failed"}
        return None
    if not _download:
        logging.info("comfy_mobile: downloading %s", REPO)
        _download = asyncio.create_task(asyncio.to_thread(_fetch))
    return {"state": "download", "mb": _have_mb(), "total": SIZE}


async def polish(request):
    """收到标签，返回建议加的标签。还没有模型就先下载，手机隔一会儿再来问。"""
    global _timer
    try:
        body = await request.json()
        tags = clean(f"{body.get('character', '')}, {body.get('scene', '')}")
        seed = int(body.get("seed", 0)) % 2**31
        nsfw = body.get("nsfw") is True   # 手机上“成人内容”开着才传 true
    except (ValueError, TypeError, AttributeError):
        raise web.HTTPBadRequest()
    wait = _ready()
    if wait:
        return web.json_response(wait)
    if _timer:
        _timer.cancel()
    try:
        found = await asyncio.to_thread(_suggest, tags, seed, nsfw)
    except Exception as e:
        logging.exception("comfy_mobile: TIPO failed")
        return web.json_response({"state": "error", "text": f"{type(e).__name__}: {e}"[:200]})
    loop = asyncio.get_running_loop()
    if _timer:
        _timer.cancel()
    _timer = loop.call_later(IDLE, lambda: loop.run_in_executor(None, _unload))
    return web.json_response({"state": "ok", "tags": found})
