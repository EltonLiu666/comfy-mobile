// 把界面上的参数变成 ComfyUI 能跑的工作流。想加节点就改这里。

export const DEFAULTS = {
  scene: "upper body, looking at viewer, smile, city street, masterpiece, best quality",
  character: "",
  negative: "lowres, bad anatomy, bad hands, extra digits, worst quality, watermark, text, nsfw",
  ckpt: "", lora: "", strength: 0.8,
  outfit: "",       // txt 里写了几套衣服时，选中的那套
  source: "lora",   // "lora" 或 "known"（底模已有的角色）
  known: null,      // 选中的已有角色 { zh, tag }
  // 第二个人，lora2 空着就是单人
  lora2: "", outfit2: "", character2: "", strength2: 0.65, edited2: false,
  size: "832x1216", count: 1, steps: 26, cfg: 5.5,
  seed: 0, lock: false, hires: false,
};

export const HIRES = { scale: 1.4, steps: 26, denoise: 0.35 };

export const tidy = (s) => s.split(/[,，\n]+/).map((x) => x.trim()).filter(Boolean).join(", ");

export function positivePrompt(p) {
  return [tidy(p.character), tidy(p.scene)].filter(Boolean).join(", ");
}

// 双人时把各自的 1girl、1boy 合起来算人数，solo 去掉，不然模型只画一个
export function pairPrompt(p) {
  const people = [p.character, p.character2].map((s) => tidy(s).split(", ").filter(Boolean));
  const count = { girl: 0, boy: 0 };
  const words = people.map((list) => list.filter((w) => {
    const m = w.match(/^(\d)(girl|boy)s?$/i);
    if (m) count[m[2].toLowerCase()] += Number(m[1]);
    return !m && !/^solo$/i.test(w);
  }).join(", "));
  const heads = Object.entries(count).filter(([, n]) => n).map(([k, n]) => `${n}${k}${n > 1 ? "s" : ""}`);
  return { scene: [...heads, tidy(p.scene)].filter(Boolean).join(", "), words };
}

// 文件名带上时间，电脑上删了图，新图也不会用到旧名字
function stamp() {
  const d = new Date(), two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

export function buildWorkflow(p, seed) {
  const [width, height] = p.size.split("x").map(Number);
  const lora = p.source === "known" ? "" : p.lora;
  const lora2 = p.lora2 && p.lora2 !== lora ? p.lora2 : "";
  const first = lora ? "2" : "1";
  const last = lora2 ? "20" : first;
  const model = [last, 0];
  const clip = [last, 1];
  const vae = ["1", 2];
  const tiles = { tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 };
  const sampler = { model, positive: ["3", 0], negative: ["4", 0], seed, cfg: p.cfg, sampler_name: "euler_ancestral", scheduler: "normal" };

  const g = {
    1: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: p.ckpt } },
    3: { class_type: "CLIPTextEncode", inputs: { clip, text: positivePrompt(p) } },
    4: { class_type: "CLIPTextEncode", inputs: { clip, text: tidy(p.negative) } },
    5: { class_type: "EmptyLatentImage", inputs: { width, height, batch_size: 1 } },
    6: { class_type: "KSampler", inputs: { ...sampler, latent_image: ["5", 0], steps: p.steps, denoise: 1 } },
    7: { class_type: "VAEDecodeTiled", inputs: { samples: ["6", 0], vae, ...tiles } },
    8: { class_type: "SaveImage", inputs: { images: ["7", 0], filename_prefix: `mobile/img_${stamp()}` } },
  };
  if (lora) {
    g[2] = { class_type: "LoraLoader", inputs: { model: ["1", 0], clip: ["1", 1], lora_name: lora, strength_model: p.strength, strength_clip: p.strength } };
  }
  if (lora2) {
    g[20] = { class_type: "LoraLoader", inputs: { model: [first, 0], clip: [first, 1], lora_name: lora2, strength_model: p.strength2, strength_clip: p.strength2 } };
  }
  if (p.lora2) {
    // 场景和两个人分开编码再接起来，发色、衣服不容易串
    const { scene, words } = pairPrompt(p);
    g[3].inputs.text = scene;
    let joined = ["3", 0];
    words.forEach((text, i) => {
      if (!text) return;
      g[21 + i] = { class_type: "CLIPTextEncode", inputs: { clip, text } };
      g[23 + i] = { class_type: "ConditioningConcat", inputs: { conditioning_to: joined, conditioning_from: [String(21 + i), 0] } };
      joined = [String(23 + i), 0];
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

// 读 LoRA 旁边的 .txt。认“触发词：”“特征词：”“强度：”，没写这些就整段当角色词。
// 一个 LoRA 有几套衣服时，每套前面单独一行写 [名字]
export function parseNote(text) {
  const parts = text.split(/^[ \t\uFEFF]*[\[【]([^\]】\r\n]+)[\]】][ \t]*\r?$/m);
  const base = parseSet(parts[0]);
  const sets = [];
  for (let i = 1; i < parts.length; i += 2) {
    const set = parseSet(parts[i + 1]);
    sets.push({ name: parts[i].trim(), words: set.words, strength: set.strength ?? base.strength });
  }
  // 没分套的，自动分出两种换装：都去掉衣服的词，一种留头饰，一种连头饰也去掉
  if (!sets.length && base.words) {
    const body = base.words.split(", ").filter((w) => !CLOTHES.test(w)).join(", ");
    sets.push({ name: "原装", words: base.words, strength: base.strength });
    const bare = body.split(", ").filter((w) => !HEADWEAR.test(w)).join(", ");
    if (bare !== body) sets.push({ name: "换装 留头饰", words: body, strength: Math.min(base.strength ?? 0.8, 0.65) });
    sets.push({ name: "彻底换装", words: bare, strength: Math.min(base.strength ?? 0.8, 0.55) });
  }
  return { ...base, sets };
}

function parseSet(text) {
  const get = (keys) => text.match(new RegExp(`^[ \\t\\uFEFF]*(?:${keys})[ \\t]*[:：][ \\t]*(.+)$`, "im"))?.[1].trim() ?? "";
  const trigger = get("触发词|trigger(?: words?)?");
  const traits = get("特征词|特征|提示词|prompt");
  const weight = get("强度|权重|推荐权重|weight|strength");
  const strength = parseFloat(weight);
  const words = trigger || traits ? tidy(`${trigger}, ${traits}`) : weight ? "" : tidy(text);
  return { words, strength: strength >= 0 && strength <= 1.2 ? strength : null };
}
