// 把界面上的参数变成 ComfyUI 能跑的工作流。想加节点就改这里。

export const DEFAULTS = {
  scene: "upper body, looking at viewer, smile, city street, masterpiece, best quality",
  character: "",
  negative: "lowres, bad anatomy, bad hands, extra digits, worst quality, watermark, text, nsfw",
  ckpt: "", lora: "", strength: 0.8,
  outfit: "",       // txt 里写了几套衣服时，选中的那套
  source: "lora",   // "lora" 或 "known"（底模已有的角色）
  known: null,      // 选中的已有角色 { zh, tag }
  others: [],       // 角色 2 起，每个是 { lora, outfit, character, strength, edited }，lora 可以空着
  order: [0],       // 从左到右站的是第几个角色，0 是角色 1
  apart: true,      // 按站位分开画；关掉就由模型自由安排
  size: "832x1216", count: 1, steps: 26, cfg: 5.5,
  seed: 0, lock: false, hires: false,
};

export const HIRES = { scale: 1.4, steps: 26, denoise: 0.35 };

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
export const tidy = (s) => s.split(/[,，\n]+/).map((x) => x.trim()).filter(Boolean).join(", ");

export function positivePrompt(p) {
  return [tidy(p.character), tidy(p.scene)].filter(Boolean).join(", ");
}

export const MOST = 4;      // 最多几个角色
export const ENOUGH = 2;    // 超过几个就提醒效果可能不好
const ROLE = { lora: "", outfit: "", character: "", strength: 0.65, edited: false };

// 以前只有“第二个人”，存的是 lora2、side2 这些。旧图和旧设置都先转成现在的样子
export function upgrade(old) {
  const { lora2, outfit2, character2, strength2, edited2, side2, ...p } = old ?? {};
  const pair = !p.others && lora2;
  const others = pair ? [{ lora: lora2, outfit: outfit2 ?? "", character: character2 ?? "", strength: strength2 ?? 0.65, edited: edited2 ?? true }] : p.others ?? [];
  p.others = others.slice(0, MOST - 1).map((r) => ({ ...ROLE, ...r }));
  if (pair) {
    p.apart = side2 === "left" || side2 === "right";   // 更早的图还不分左右
    p.order = side2 === "left" ? [1, 0] : [0, 1];
  }
  const all = [0, ...p.others.map((_, i) => i + 1)];
  if (!Array.isArray(p.order) || [...p.order].sort().join() !== all.join()) p.order = all;
  return p;
}

// 所有角色，第一个是角色 1
export const people = (p) => [
  { lora: p.source === "known" ? "" : p.lora, character: p.character, strength: p.strength }, ...(p.others ?? [])];

// 多人时把各自的 1girl、1boy 合起来算人数，solo 去掉，不然模型只画一个
export function groupPrompt(p) {
  const lists = people(p).map((r) => tidy(r.character).split(", ").filter(Boolean));
  const count = { girl: 0, boy: 0 };
  const words = lists.map((list) => list.filter((w) => {
    const m = w.match(/^(\d)(girl|boy)s?$/i);
    if (m) count[m[2].toLowerCase()] += Number(m[1]);
    return !m && !/^solo$/i.test(w);
  }).join(", "));
  const heads = Object.entries(count).filter(([, n]) => n).map(([k, n]) => `${n}${k}${n > 1 ? "s" : ""}`);
  // 分开画时每人各用一份：自己的人数和词，加上画面
  const alone = lists.map((list) => [...list.filter((w) => !/^solo$/i.test(w)), tidy(p.scene)].filter(Boolean).join(", "));
  return { scene: [...heads, tidy(p.scene)].filter(Boolean).join(", "), words, alone };
}

// 从左数第 i 个人占的一条，相邻的重叠一点，柔和过渡
function column(i, n, width) {
  const line = (k) => Math.round(width * k / n / 8) * 8, more = Math.round(width * 0.06 / 8) * 8;
  const x = i ? line(i) - more : 0, end = i < n - 1 ? line(i + 1) + more : width;
  return { x, w: end - x, left: i ? more * 2 : 0, right: i < n - 1 ? more * 2 : 0 };
}

// 每个人的词只管自己站的那一条，墨镜、发色就不会戴到别人头上。
// 整体画面只在前半程管构图，之后全交给各人的那块。返回接到采样器的正面条件
function splitSides(g, p, clip, alone, width, height) {
  g[30] = { class_type: "ConditioningSetAreaStrength", inputs: { conditioning: ["3", 0], strength: 0.4 } };
  g[31] = { class_type: "ConditioningSetTimestepRange", inputs: { conditioning: ["30", 0], start: 0, end: 0.5 } };
  g[32] = { class_type: "SolidMask", inputs: { value: 0, width, height } };
  let joined = ["31", 0];
  p.order.forEach((who, i) => {
    const id = (n) => String(400 + i * 10 + n), { x, w, left, right } = column(i, p.order.length, width);
    g[id(0)] = { class_type: "CLIPTextEncode", inputs: { clip, text: alone[who] } };
    g[id(1)] = { class_type: "SolidMask", inputs: { value: 1, width: w, height } };
    g[id(2)] = { class_type: "FeatherMask", inputs: { mask: [id(1), 0], left, top: 0, right, bottom: 0 } };
    g[id(3)] = { class_type: "MaskComposite", inputs: { destination: ["32", 0], source: [id(2), 0], x, y: 0, operation: "add" } };
    g[id(4)] = { class_type: "ConditioningSetMask", inputs: { conditioning: [id(0), 0], mask: [id(3), 0], strength: 1, set_cond_area: "default" } };
    g[id(5)] = { class_type: "ConditioningCombine", inputs: { conditioning_1: joined, conditioning_2: [id(4), 0] } };
    joined = [id(5), 0];
  });
  return joined;
}

// txt 里“不要”的词，出图时临时接在负面词后面，用户写的负面词一个字都不动
// 画面或角色词里自己写了的就不挡，免得跟新衣服打架；负面词里本来就有的不重复加
export function avoidWords(p) {
  const wanted = tidy([p.scene, ...people(p).map((r) => r.character)].join(",")).toLowerCase();
  const already = new Set(tidy(p.negative).toLowerCase().split(", "));
  return [...new Set(tidy(p.avoid ?? "").split(", "))].filter((w) => w && !wanted.includes(w.toLowerCase()) && !already.has(w.toLowerCase())).join(", ");
}

// 文件名带上时间，电脑上删了图，新图也不会用到旧名字
function stamp() {
  const d = new Date(), two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

export function buildWorkflow(p, seed) {
  const [width, height] = p.size.split("x").map(Number);
  // 每个角色的 LoRA 依次挂上，同一个只挂一次
  const loras = people(p).filter((r, i, all) => r.lora && all.findIndex((x) => x.lora === r.lora) === i);
  const loader = (i) => (i ? String(200 + i) : "2");
  const last = loras.length ? loader(loras.length - 1) : "1";
  const model = [last, 0];
  const clip = [last, 1];
  const vae = ["1", 2];
  const tiles = { tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 };
  const sampler = { model, positive: ["3", 0], negative: ["4", 0], seed, cfg: p.cfg, sampler_name: "euler_ancestral", scheduler: "normal" };

  const g = {
    1: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: p.ckpt } },
    3: { class_type: "CLIPTextEncode", inputs: { clip, text: positivePrompt(p) } },
    4: { class_type: "CLIPTextEncode", inputs: { clip, text: [tidy(p.negative), avoidWords(p)].filter(Boolean).join(", ") } },
    5: { class_type: "EmptyLatentImage", inputs: { width, height, batch_size: 1 } },
    6: { class_type: "KSampler", inputs: { ...sampler, latent_image: ["5", 0], steps: p.steps, denoise: 1 } },
    7: { class_type: "VAEDecodeTiled", inputs: { samples: ["6", 0], vae, ...tiles } },
    8: { class_type: "SaveImage", inputs: { images: ["7", 0], filename_prefix: `mobile/img_${stamp()}` } },
  };
  loras.forEach((r, i) => {
    const from = i ? loader(i - 1) : "1";
    g[loader(i)] = { class_type: "LoraLoader", inputs: { model: [from, 0], clip: [from, 1], lora_name: r.lora, strength_model: r.strength, strength_clip: r.strength } };
  });
  if (p.others.length) {
    // 默认按站位分开；不分的话，场景和每个人分开编码再接起来
    const { scene, words, alone } = groupPrompt(p);
    g[3].inputs.text = scene;
    let joined = ["3", 0];
    if (p.apart) joined = splitSides(g, p, clip, alone, width, height);
    else words.forEach((text, i) => {
      if (!text) return;
      g[300 + i] = { class_type: "CLIPTextEncode", inputs: { clip, text } };
      g[320 + i] = { class_type: "ConditioningConcat", inputs: { conditioning_to: joined, conditioning_from: [String(300 + i), 0] } };
      joined = [String(320 + i), 0];
    });
    sampler.positive = joined;
    g[6].inputs.positive = joined;
  }
  if (p.hires) {
    g[9] = { class_type: "ImageScaleBy", inputs: { image: ["7", 0], upscale_method: "lanczos", scale_by: HIRES.scale } };
    g[10] = { class_type: "VAEEncodeTiled", inputs: { pixels: ["9", 0], vae, ...tiles } };
    g[11] = { class_type: "KSampler", inputs: { ...sampler, latent_image: ["10", 0], steps: HIRES.steps, denoise: HIRES.denoise } };
    g[12] = { class_type: "VAEDecodeTiled", inputs: { samples: ["11", 0], vae, ...tiles } };
    g[8].inputs.images = ["12", 0];
  }
  return g;
}

// 看到这些词就当是衣服；发饰、耳朵、尾巴这类不算
const CLOTHES = /\b(dress|clothes|clothing|outfit|costume|uniform|armou?r|bodysuit|leotard|techwear|kimono|hanfu|cheongsam|qipao|robe|suit|shirt|t-shirt|blouse|sweater|hoodie|jacket|coat|cape|cloak|vest|top|corset|skirt|shorts|pants|jeans|trousers|legwear|thighhighs?|pantyhose|stockings|socks?|kneehighs|leggings|garter straps?|thigh straps?|gloves?|sleeves?|sleeveless|collar|turtleneck|necktie|bowtie|scarf|belt|apron|hat|footwear|boots?|shoes?|heels|sandals|swimsuit|bikini|underwear|bra|panties|bare shoulders|bare legs|knee ?pads?|harness|cutout)\b/i;

const HEADWEAR = /\b(hair ?(ornament|flower|ribbon|bow|clip|pin|band|stick)s?|headband|headpiece|headdress|veil|tiara|crown)\b/i;

// 修图时每个部位只用跟它有关的词，姿势、场景会让模型在小方块里又画一整个人
const FACE = /\b(hair|bangs|ahoge|braids?|twintails|ponytail|sidelocks|eyes?|eyelashes|eyebrows|smile|smirk|grin|frown|blush|mouth|lips|tongue|tears|crying|sweat|expression\w*|looking|wink|goggles|glasses|sunglasses|mask|horns?|ears|freckles|mole|makeup|veil|tiara|crown|headgear|earrings|quality|masterpiece|from side|profile)\b/i;

const HANDS = /\b(gloves?|gauntlets?|sleeves?|sleeveless|cuffs?|bracelets?|rings?|nails?|nail polish|holding|hands?|fingers?|arms?|shoulders?|jacket|coat|shirt)\b/i;
const LEGS = /\b(legs?|legwear|thigh\w*|pantyhose|stockings|socks?|kneehighs|leggings|garter straps?|knee\w*|foot|feet|footwear|barefoot|boots?|shoes?|heels|sandals|pants|jeans|trousers|shorts|skirt|dress|sitting|standing|lying|walking|running|squatting|crossed)\b/i;
const HAIR = /\b(hair\w*|bangs|ahoge|braids?|twintails|ponytail|sidelocks|bun|horns?|ears|halo|hat|headgear)\b/i;
const POSE = /\b(sitting|standing|lying|walking|running|leaning|kneeling|squatting|crossed|arms?|from (side|behind|above|below)|bodysuit|leotard|shoulders?|midriff|navel|waist|back)\b/i;
// 背景里不要出现跟人有关的词
const PERSON = /\b(\d+(girl|boy)s?|solo|couple|viewer|upper body|cowboy shot|full body|portrait|close-up|hug\w*|kiss\w*|together|person|man|woman)\b/i;
const PLAIN = /\b(quality|masterpiece)\b/i;

// 轻修、标准、重画各重画多少；整张容易走样，都低一点
const POWER = { part: [0.35, 0.5, 0.62], whole: [0.25, HIRES.denoise, 0.5] };

// b.who 是 -1 就是“不选”：不挂 LoRA，也不带任何角色的词
const repairer = (p, b) => (b.who === -1 ? { lora: "", character: "", strength: 0 } : people(p)[b.who ?? 0]);

// 框住的那块该写什么词
function partWords(p, b) {
  // 逻辑重修：用原图的词，只多要一个“接得上”
  if (b.kind === "logic") return { text: [...positivePrompt(p).split(", "), "seamless blending", "consistent lighting"], avoid: [] };
  const own = tidy(repairer(p, b).character).split(", ").filter(Boolean);
  const scene = tidy(p.scene).split(", ").filter(Boolean);
  const pick = (...kinds) => [...own, ...scene].filter((w) => PLAIN.test(w) || kinds.some((k) => k.test(w)));
  if (b.kind === "hand") return {
    text: [...pick(HANDS), "close-up", "detailed hands", "five fingers"],
    avoid: ["bad hands", "extra fingers", "missing fingers", "fused fingers", "deformed hands", "extra hands", "extra arms"],
  };
  if (b.kind === "leg") return {
    text: [...pick(LEGS), "legs", "close-up", "highly detailed"],
    avoid: ["bad anatomy", "bad feet", "extra legs", "fused legs", "missing legs", "extra toes", "deformed"],
  };
  if (b.kind === "hair") return {
    text: [...pick(HAIR, HEADWEAR), "close-up", "detailed hair"],
    avoid: ["blurry", "messy lines"],
  };
  if (b.kind === "body") return {
    text: [...pick(CLOTHES, POSE).filter((w) => !/\b(footwear|boots?|shoes?|heels|sandals|socks?)\b/i.test(w)), "close-up", "highly detailed"],
    avoid: ["bad anatomy", "extra arms", "extra limbs", "bad proportions", "deformed"],
  };
  if (b.kind === "back") return {
    text: [...scene.filter((w) => ![FACE, HAIR, HANDS, LEGS, POSE, CLOTHES, HEADWEAR, PERSON].some((k) => k.test(w)) || PLAIN.test(w)), "no humans", "scenery", "highly detailed"],
    avoid: ["1girl", "1boy", "people", "face", "blurry"],
  };
  return {
    text: [...own.filter((w) => HEADWEAR.test(w) || FACE.test(w) || !CLOTHES.test(w)), ...scene.filter((w) => FACE.test(w)), "close-up", "detailed face", "detailed eyes", "beautiful eyes"],
    avoid: ["blurry eyes", "bad eyes", "asymmetrical eyes", "empty eyes"],
  };
}

// 整张重画：就是出图时“放大重绘”的后半段，只是从旧图开始。已经放大过的不再放大
function buildWholeFix(p, name, b, seed) {
  const g = buildWorkflow({ ...p, hires: true }, seed);
  for (const id of [5, 6, 7]) delete g[id];
  g[60] = { class_type: "LoadImage", inputs: { image: `mobile/${name} [output]` } };
  g[9].inputs.image = ["60", 0];
  if (b.width > Number(p.size.split("x")[0]) * 1.2) g[9].inputs.scale_by = 1;
  g[11].inputs.denoise = POWER.whole[b.power];
  return g;
}

// 真正拿去重画的那块：比框四周多带一圈，让模型看得到周围，这一圈也用来柔和过渡，框里面就能修满。
// 返回裁哪里、放大到多大（64 的倍数）、放大几倍
export function fixArea(b) {
  if (b.kind === "logic") return logicArea(b);
  const more = Math.round(Math.max(b.w, b.h) * 0.15);
  const x = Math.max(b.x - more, 0), y = Math.max(b.y - more, 0);
  const w = Math.min(b.x + b.w + more, b.width) - x, h = Math.min(b.y + b.h + more, b.height) - y;
  const area = Math.min(Math.max(w * h, 1024 * 1024), 1.9e6);   // 至少一百万像素，太大了 4G 显存吃不消
  const k = Math.sqrt(area / (w * h)), whole64 = (v) => Math.max(Math.round(v * k / 64), 4) * 64;
  return { x, y, w, h, toW: whole64(w), toH: whole64(h), k };
}

// 逻辑重修：修过的地方和周围接不上时，只重画上次那个框边缘的一圈。强度固定，太低接不上，太高又会画出新东西
const LOGIC_DENOISE = 0.45;

// 要多看一些周围：边长约为框长边的 1.6 倍，在 384 到 768 之间，图越大跟着放大；框本身更大时至少包住框
function logicArea(b) {
  const scale = Math.max(1, Math.min(b.width, b.height) / 832);
  const side = Math.round(clamp(Math.max(b.w, b.h) * 1.6, 384 * scale, 768 * scale));
  const w = Math.min(b.width, Math.max(side, b.w)), h = Math.min(b.height, Math.max(side, b.h));
  const x = clamp(Math.round(b.x + b.w / 2 - w / 2), 0, b.width - w), y = clamp(Math.round(b.y + b.h / 2 - h / 2), 0, b.height - h);
  const k = 1024 / Math.max(w, h), whole64 = (v) => Math.max(Math.round(v * k / 64), 4) * 64;
  return { x, y, w, h, toW: whole64(w), toH: whole64(h), k };
}

// 环形遮罩：框中间约七成不动，框的边缘重画得最多，再往外逐渐减到不动
function ringMask(g, b, a) {
  const w = Math.max(1, Math.round(b.w * 0.7)), h = Math.max(1, Math.round(b.h * 0.7));
  const soft = Math.max(2, Math.round(Math.min(b.w - w, b.h - h) / 2));
  g[80] = { class_type: "SolidMask", inputs: { value: 1, width: a.w, height: a.h } };
  g[81] = { class_type: "FeatherMask", inputs: { mask: ["80", 0], left: b.x - a.x, top: b.y - a.y, right: a.x + a.w - b.x - b.w, bottom: a.y + a.h - b.y - b.h } };
  g[82] = { class_type: "SolidMask", inputs: { value: 1, width: w, height: h } };
  g[83] = { class_type: "FeatherMask", inputs: { mask: ["82", 0], left: soft, top: soft, right: soft, bottom: soft } };
  g[84] = { class_type: "MaskComposite", inputs: { destination: ["81", 0], source: ["83", 0], x: Math.round(b.x + (b.w - w) / 2) - a.x, y: Math.round(b.y + (b.h - h) / 2) - a.y, operation: "subtract" } };
  g[85] = { class_type: "SetLatentNoiseMask", inputs: { samples: ["63", 0], mask: ["84", 0] } };
  g[64].inputs.latent_image = ["85", 0];
  g[69].inputs.mask = ["84", 0];   // 贴回原图也用同一个遮罩
  delete g[67];
  delete g[68];
}

// 从图片里存的工作流找出上次修的框。整张修复和普通出图没有框，返回空
export function previousBox(graph) {
  const nodes = Object.values(graph ?? {}), crop = nodes.find((n) => n.class_type === "ImageCrop")?.inputs;
  const paste = nodes.find((n) => n.class_type === "ImageCompositeMasked")?.inputs;
  if (!crop || !paste) return null;
  // 羽化的宽度就是裁剪的边到框的距离。逻辑重修的遮罩多套了一层
  const mask = graph[paste.mask?.[0]];
  const soft = (mask?.class_type === "MaskComposite" ? graph[mask.inputs.destination[0]] : mask)?.inputs ?? {};
  const [left, top, right, bottom] = ["left", "top", "right", "bottom"].map((k) => Number(soft[k]) || 0);
  return { x: crop.x + left, y: crop.y + top, w: Math.max(crop.width - left - right, 1), h: Math.max(crop.height - top - bottom, 1) };
}

// b：kind 修哪里（face、hand、leg、hair、body、back、logic、whole），框的位置 { x, y, w, h }，原图大小 { width, height }，
// who 修第几个角色（从 0 数，-1 是不选），power 重画多少（0 到 2）
export function buildFix(p, name, b, seed) {
  p = upgrade(p);
  if (b.kind === "whole") return buildWholeFix(p, name, b, seed);
  // 背景跟人没关系，不挂 LoRA，免得又画出一个人。逻辑重修只管接上，也不挂
  const { lora: own, strength: power } = repairer(p, b);
  const lora = b.kind === "back" || b.kind === "logic" ? "" : own;
  const last = lora ? "2" : "1";
  const { text, avoid } = partWords(p, b);
  const negative = [tidy(p.negative), avoidWords(p), ...avoid];
  const a = fixArea(b), clip = [last, 1], vae = ["1", 2];
  const tiles = { tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 };
  const g = {
    1: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: p.ckpt } },
    3: { class_type: "CLIPTextEncode", inputs: { clip, text: [...new Set(text)].join(", ") } },
    4: { class_type: "CLIPTextEncode", inputs: { clip, text: negative.filter(Boolean).join(", ") } },
    60: { class_type: "LoadImage", inputs: { image: `mobile/${name} [output]` } },
    61: { class_type: "ImageCrop", inputs: { image: ["60", 0], width: a.w, height: a.h, x: a.x, y: a.y } },
    62: { class_type: "ImageScale", inputs: { image: ["61", 0], upscale_method: "lanczos", width: a.toW, height: a.toH, crop: "disabled" } },
    63: { class_type: "VAEEncodeTiled", inputs: { pixels: ["62", 0], vae, ...tiles } },
    64: { class_type: "KSampler", inputs: { model: [last, 0], positive: ["3", 0], negative: ["4", 0], latent_image: ["63", 0], seed, steps: p.steps, cfg: p.cfg, sampler_name: "euler_ancestral", scheduler: "normal", denoise: POWER.part[b.power] } },
    65: { class_type: "VAEDecodeTiled", inputs: { samples: ["64", 0], vae, ...tiles } },
    66: { class_type: "ImageScale", inputs: { image: ["65", 0], upscale_method: "lanczos", width: a.w, height: a.h, crop: "disabled" } },
    // 边上柔和过渡；贴着图片边缘的那一侧不用
    67: { class_type: "SolidMask", inputs: { value: 1, width: a.w, height: a.h } },
    68: { class_type: "FeatherMask", inputs: { mask: ["67", 0], left: a.x && b.x - a.x, top: a.y && b.y - a.y, right: a.x + a.w < b.width ? a.x + a.w - b.x - b.w : 0, bottom: a.y + a.h < b.height ? a.y + a.h - b.y - b.h : 0 } },
    69: { class_type: "ImageCompositeMasked", inputs: { destination: ["60", 0], source: ["66", 0], x: a.x, y: a.y, resize_source: false, mask: ["68", 0] } },
    70: { class_type: "SaveImage", inputs: { images: ["69", 0], filename_prefix: `mobile/img_${stamp()}` } },
  };
  if (b.kind === "logic") {
    g[64].inputs.denoise = LOGIC_DENOISE;
    ringMask(g, b, a);
  }
  if (lora) g[2] = { class_type: "LoraLoader", inputs: { model: ["1", 0], clip: ["1", 1], lora_name: lora, strength_model: power, strength_clip: power } };
  return g;
}

// 读 LoRA 旁边的 .txt。认“触发词：”“特征词：”“强度：”“不要：”，没写这些就整段当角色词。
// 一个 LoRA 有几套衣服时，每套前面单独一行写 [名字]
export function parseNote(text) {
  const parts = text.split(/^[ \t\uFEFF]*[\[【]([^\]】\r\n]+)[\]】][ \t]*\r?$/m);
  const base = parseSet(parts[0]);
  const sets = [];
  for (let i = 1; i < parts.length; i += 2) {
    const set = parseSet(parts[i + 1]);
    sets.push({ name: parts[i].trim(), words: set.words, strength: set.strength ?? base.strength, avoid: set.avoid || base.avoid });
  }
  // 没分套的，自动分出两种换装：都去掉衣服的词，一种留头饰，一种连头饰也去掉
  if (!sets.length && base.words) {
    const body = base.words.split(", ").filter((w) => !CLOTHES.test(w)).join(", ");
    // 去掉的词同时放进“不要”，强度就能高一点，脸和发色不容易走样
    const without = (words) => [base.avoid, ...base.words.split(", ").filter((w) => !words.split(", ").includes(w))].filter(Boolean).join(", ");
    sets.push({ name: "原装", words: base.words, strength: base.strength, avoid: base.avoid });
    const bare = body.split(", ").filter((w) => !HEADWEAR.test(w)).join(", ");
    if (bare !== body) sets.push({ name: "换装 留头饰", words: body, strength: Math.min(base.strength ?? 0.8, 0.75), avoid: without(body) });
    sets.push({ name: "彻底换装", words: bare, strength: Math.min(base.strength ?? 0.8, 0.75), avoid: without(bare) });
  }
  return { ...base, sets };
}

function parseSet(text) {
  const get = (keys) => text.match(new RegExp(`^[ \\t\\uFEFF]*(?:${keys})[ \\t]*[:：][ \\t]*(.+)$`, "im"))?.[1].trim() ?? "";
  const trigger = get("触发词|trigger(?: words?)?");
  const traits = get("特征词|特征|提示词|prompt");
  const weight = get("强度|权重|推荐权重|weight|strength");
  const strength = parseFloat(weight);
  const avoid = tidy(get("不要|避开|avoid"));
  const words = trigger || traits ? tidy(`${trigger}, ${traits}`) : weight || avoid ? "" : tidy(text);
  return { words, avoid, strength: strength >= 0 && strength <= 1.2 ? strength : null };
}
