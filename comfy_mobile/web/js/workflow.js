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

// 默认负面词。“成人内容”开着时不带最后的 nsfw
export const defaultNegative = (nsfw) => nsfw ? DEFAULTS.negative.replace(/,\s*nsfw\s*$/, "") : DEFAULTS.negative;

export const HIRES = { scale: 1.4, steps: 26, denoise: 0.35 };

export const tidy = (s) => s.split(/[,，\n]+/).map((x) => x.trim()).filter(Boolean).join(", ");

// 网上的词常写成 black_gloves，认词的时候当成空格，送去画的还是原来的写法
const spaced = (w) => w.replace(/_/g, " ");

export function positivePrompt(p) {
  return [tidy(p.character), tidy(p.scene)].filter(Boolean).join(", ");
}

export const MOST = 4;      // 最多几个角色
export const ENOUGH = 2;    // 超过几个就提醒效果可能不好
// source 是 "lora" 或 "known"（底模自带的角色，known 是 { zh, tag }，这时 lora 是空的）
const ROLE = { source: "lora", known: null, lora: "", outfit: "", character: "", strength: 0.65, edited: false };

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

// 多人时靠 1girl、1boy 算人数。这个角色写了词却没写是男是女，就会少算一个
export const uncounted = (role) => Boolean(role.character.trim()) && !/\b\d\+?(girl|boy|other)s?\b/i.test(role.character);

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
  const wanted = spaced(tidy([p.scene, ...people(p).map((r) => r.character)].join(","))).toLowerCase();
  const already = new Set(tidy(p.negative).toLowerCase().split(", "));
  return [...new Set(tidy(p.avoid ?? "").split(", "))].filter((w) => w && !wanted.includes(spaced(w).toLowerCase()) && !already.has(w.toLowerCase())).join(", ");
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
const FACE = /\b(hair|bangs|ahoge|braids?|twintails|ponytail|sidelocks|eyes?|eyelashes|eyebrows|smile|smirk|grin|frown|blush|mouth|lips|tongue|tears|crying|sweat|expression\w*|looking|wink|goggles|glasses|sunglasses|eyewear|visor|eyepatch|blindfold|mask|horns?|ears|freckles|mole|makeup|veil|tiara|crown|headgear|earrings|quality|masterpiece|from side|profile)\b/i;

const HANDS = /\b(gloves?|gauntlets?|sleeves?|sleeveless|cuffs?|bracelets?|rings?|nails?|nail polish|holding|hands?|fingers?|arms?|shoulders?|jacket|coat|shirt)\b/i;
const LEGS = /\b(legs?|legwear|thigh\w*|pantyhose|stockings|socks?|kneehighs|leggings|garter straps?|knee\w*|foot|feet|footwear|barefoot|boots?|shoes?|heels|sandals|pants|jeans|trousers|shorts|skirt|dress|sitting|standing|lying|walking|running|squatting|crossed)\b/i;
const HAIR = /\b(hair\w*|bangs|ahoge|braids?|twintails|ponytail|sidelocks|bun|horns?|ears|halo|hat|headgear)\b/i;
const POSE = /\b(sitting|standing|lying|walking|running|leaning|kneeling|squatting|crossed|arms?|from (side|behind|above|below)|bodysuit|leotard|shoulders?|midriff|navel|waist|back)\b/i;
// 背景里不要出现跟人有关的词
const PERSON = /\b(\d+(girl|boy)s?|solo|couple|viewer|upper body|cowboy shot|full body|portrait|close-up|hug\w*|kiss\w*|together|person|man|woman)\b/i;
const PLAIN = /\b(quality|masterpiece)\b/i;

// 成人内容开着时，修复才多带这些词。都只从原图的提示词里挑，原图没写的不凭空加
const ADULT = /\b(nsfw|explicit|nude|naked|topless|bottomless|uncensored|breasts?\w*|nipples?|areolae?|cleavage|sideboob|underboob|pussy\w*|penis|testicles|erection|vaginal|anal|sex|cum\w*|ejaculat\w*|ass|butt|groin|crotch|cameltoe|spread (pussy|anus)|hetero|\w*job|fingering|masturbat\w*|straddl\w*|cowgirl\w*|missionary|doggystyle|girl on top|ahegao|orgasm\w*|afterglow|drool\w*|saliva\w*|heavy breathing|aroused|female ejaculation)\b/i;
// 背景里连身体部位也不要
const BODY = /\b(breasts?|nipples?|areolae?|cleavage|navel|midriff|stomach|belly|thighs?|hips|ass|butt|groin|crotch|pussy|penis|nude|naked|torso|chest|collarbone|nape|abs|feet|foot|toes?|hands?|fingers?)\b/i;
const UPPER = /\b(nude|naked|topless|breasts?|nipples?|cleavage|areolae?)\b/i;
const LEWD_FACE = /\b(ahegao|drool\w*|saliva\w*|heavy breathing|orgasm\w*|afterglow|aroused|rolling eyes|fucked silly|torogao)\b/i;
const LEWD_HAND = /\b(nude|naked|handjob|fingering|grop\w*|grabbing\w*|breast grab|ass grab|guiding|reaching|masturbat\w*|holding (penis|another's \w+))\b/i;
const LEWD_LEG = /\b(nude|naked|bottomless|spread legs|leg lock|legs up|legs around \w+|footjob|thigh sex|bare legs|thighs?)\b/i;
// 私处按部位分，不按性别分。固定的词原图没写也会加；其他词只从原图里挑相关的
export const PRIVATE = {
  penis: {
    words: ["nsfw", "uncensored", "nude", "lower body", "groin", "penis", "detailed penis"],
    extra: /^(penis|erect penis|erection|large penis|huge penis|veiny penis|foreskin|testicles|pubic hair|precum|handjob)$/,
  },
  pussy: {
    words: ["nsfw", "uncensored", "nude", "lower body", "crotch", "pussy", "vulva", "labia", "clitoris", "detailed pussy"],
    extra: /^(pussy|spread pussy|pussy juice|labia|clitoris|vulva|pubic hair|cameltoe|fingering)$/,
  },
  nipples: {
    words: ["nsfw", "uncensored", "breasts", "nipples", "areolae", "detailed nipples", "detailed breasts"],
    extra: /^(topless|breasts|small breasts|medium breasts|large breasts|huge breasts|flat chest|nipples|puffy nipples|inverted nipples|areolae|cleavage|lactation|breast milk|nipple piercing)$/,
  },
  union: {
    words: ["nsfw", "uncensored", "nude", "lower body", "crotch", "sex", "penetration", "penis"],
    extra: /^(sex|penetration|testicles|pussy juice|pubic hair|deep penetration)$/,
  },
};
// 原图有精液才带上，而且要是这个部位上的
const CUM = /^(cum|cumdrip|creampie|ejaculation|precum|female ejaculation|cum (in|on|inside) (pussy|penis|breasts|nipples|ass|anus|body|stomach))$/;
// 轻修、标准、重画各重画多少；整张容易走样，都低一点
const POWER = { part: [0.35, 0.5, 0.62], whole: [0.25, HIRES.denoise, 0.5] };

// 去掉加重的括号和数字再比对，原来的写法留着
const bare = (w) => w.toLowerCase().replace(/[()\[\]{}]/g, "").replace(/:\s*[\d.]+$/, "").replace(/_/g, " ").trim();

// b.who 是 -1 就是“不选”：不挂 LoRA，也不带任何角色的词
const repairer = (p, b) => b.who === -1 ? { lora: "", character: "", strength: 0 } : people(p)[b.who ?? 0];

// 框住的那块该写什么词。b.nsfw 是“成人内容”开着
// 一组词一起加权 (a, b:1.2)，只挑出其中几个时会剩下半个括号，连同加重的数字一起去掉
const even = (text) => { const plain = text.replace(/\\[()]/g, ""); return plain.split("(").length === plain.split(")").length; };
const mend = (words) => (even(words.join(", ")) ? words
  : words.map((w) => (even(w) ? w : w.replace(/(?<!\\)[()]/g, "").replace(/:\s*[\d.]+$/, "").trim())).filter(Boolean));

// 眼睛看不见的角色，修脸时不能再要“漂亮的眼睛”，不然会透过墨镜画出眼睛。推到头上、挂在脖子上的不算
const noEyes = (words) => words.some((w) => /\b(covered eyes|closed eyes|blindfold|sunglasses)\b/i.test(spaced(w)))
  && !words.some((w) => /\b(on head|around neck)\b/i.test(spaced(w)));

// 框住的那块该写什么词
function partWords(p, b) {
  const own = tidy(repairer(p, b).character).split(", ").filter(Boolean);
  const scene = tidy(p.scene).split(", ").filter(Boolean);
  const pick = (...kinds) => [...own, ...scene].filter((w) => PLAIN.test(spaced(w)) || kinds.some((k) => k.test(spaced(w))));
  const adult = Boolean(b.nsfw);
  // LoRA 的触发词。衣服和腿要靠它认出是哪一套，单看衣服的词画不准。角色词里删掉了的就不带
  const trigger = (b.trigger ?? []).filter((w) => own.includes(w));
  if (b.kind === "hand") return {
    text: [...pick(HANDS, ...(adult ? [LEWD_HAND] : [])), "close-up", "detailed hands", "five fingers"],
    avoid: ["bad hands", "extra fingers", "missing fingers", "fused fingers", "deformed hands", "extra hands", "extra arms"],
  };
  if (b.kind === "leg") return {
    text: [...trigger, ...pick(LEGS, ...(adult ? [LEWD_LEG] : [])), "legs", "close-up", "highly detailed"],
    avoid: ["bad anatomy", "bad feet", "extra legs", "fused legs", "missing legs", "extra toes", "deformed"],
  };
  if (b.kind === "body") return {
    text: [...trigger, ...pick(CLOTHES, POSE, ...(adult ? [UPPER] : [])).filter((w) => !/\b(footwear|boots?|shoes?|heels|sandals|socks?)\b/i.test(spaced(w))), "close-up", "highly detailed"],
    avoid: ["bad anatomy", "extra arms", "extra limbs", "bad proportions", "deformed"],
  };
  // 背景不管开关，跟人、身体和成人有关的词都去掉
  if (b.kind === "back") return {
    text: [...scene.filter((w) => ![FACE, HAIR, HANDS, LEGS, POSE, CLOTHES, HEADWEAR, PERSON, ADULT, BODY].some((k) => k.test(spaced(w))) || PLAIN.test(spaced(w))), "no humans", "scenery", "highly detailed"],
    avoid: ["1girl", "1boy", "people", "face", "blurry"],
  };
  if (adult && Object.hasOwn(PRIVATE, b.kind)) {
    const part = PRIVATE[b.kind];
    const all = [...people(p).map((r) => tidy(r.character)), tidy(p.scene)].join(", ").toLowerCase().split(", ");
    const anal = all.some((w) => /\banal\b/.test(w));
    const fixed = [...part.words];
    if (b.kind === "union") fixed.push(...(anal ? ["anal", "anus"] : ["vaginal", "pussy"]));
    const extra = [...own, ...scene].filter((w) => {
      const t = bare(w);
      if (PLAIN.test(spaced(w)) || part.extra.test(t) || /^(wet|wet skin|sweat)$/.test(t)) return true;
      if (!CUM.test(t)) return false;
      const where = t.match(/\b(?:in|on|inside) (\w+)$/)?.[1];
      if (!where) {
        if (t === "female ejaculation") return b.kind === "pussy" || (b.kind === "union" && !anal);
        if (t === "creampie") return b.kind !== "nipples" && b.kind !== "penis";
        if (t === "precum") return b.kind === "penis" || b.kind === "union";
        return true;
      }
      return {
        penis: ["penis", "body"],
        pussy: ["pussy", "body"],
        nipples: ["breasts", "nipples", "body"],
        union: anal ? ["ass", "anus", "penis", "body"] : ["pussy", "penis", "body"],
      }[b.kind].includes(where);
    });
    // 原图写了相关姿势才带上，不凭空改变姿势。有性行为上下文时，把体位词也带上，帮助保住原来的结构
    const joined = all.some((w) => /^(sex|vaginal|anal|penetration|intercourse)$/.test(bare(w)));
    const poseRe = b.kind === "nipples"
      ? /^(from side|from above|from front)$/
      : /^(spread legs|legs up|legs together|from behind|from below|from side|from front|reverse upright straddle|upright straddle|straddling|straddle|sitting on lap|sitting on person|girl on top|cowgirl position|reverse cowgirl position|missionary|doggystyle|sex from behind|all fours|on back|kneeling)$/;
    const pose = scene.filter((w) => poseRe.test(bare(w)));
    // 有性行为上下文时，补上插入状态的词；原图没写的部位词不凭空加
    const link = [];
    if (joined && b.kind !== "nipples") {
      link.push("sex", "penetration");
      if (anal) link.push("anal");
      else link.push("vaginal", "penis in pussy");
    }
    return {
      text: [...fixed, ...link, ...pose, ...extra, "skin texture", "highly detailed"],
      avoid: ["censored", "mosaic", "mosaic censoring", "bar censor", "convenient censoring", "bad anatomy", "bad proportions", "deformed", "text", "watermark", "signature"],
    };
  }
  // 脸和头发一起修。方框很难只框住头发，分开修的话，框到的脸没有词可用，会走样
  return {
    text: [...own.filter((w) => HEADWEAR.test(spaced(w)) || FACE.test(spaced(w)) || !CLOTHES.test(spaced(w))), ...scene.filter((w) => FACE.test(spaced(w)) || (adult && LEWD_FACE.test(spaced(w)))), "close-up", "detailed face", ...(noEyes([...own, ...scene]) ? [] : ["detailed eyes", "beautiful eyes"]), "detailed hair"],
    avoid: noEyes([...own, ...scene]) ? [] : ["blurry eyes", "bad eyes", "asymmetrical eyes", "empty eyes"],
  };
}

// 成人内容开着、修的又是成人内容时，负面词里的 nsfw 会压掉要修的东西，只在这次修复里去掉它
const LEWD = /\b(nsfw|nude|naked|sex|vaginal|anal|penis|pussy|nipples?|breasts?|topless|ahegao)\b/i;
function fixNegative(p, b) {
  const words = tidy(p.negative).split(", ").filter(Boolean);
  const adult = b.nsfw && b.kind !== "back" && (Object.hasOwn(PRIVATE, b.kind) || LEWD.test([...people(p).map((r) => r.character), p.scene].join(", ")));
  return (adult ? words.filter((w) => w.toLowerCase() !== "nsfw") : words).join(", ");
}

// 整张重画：就是出图时“放大重绘”的后半段，只是从旧图开始。已经放大过的不再放大
function buildWholeFix(p, name, b, seed) {
  const g = buildWorkflow({ ...p, hires: true }, seed);
  for (const id of [5, 6, 7]) delete g[id];
  g[60] = { class_type: "LoadImage", inputs: { image: `mobile/${name} [output]` } };
  g[9].inputs.image = ["60", 0];
  if (b.width > Number(p.size.split("x")[0]) * 1.2) g[9].inputs.scale_by = 1;
  g[11].inputs.denoise = POWER.whole[b.power];
  const negative = fixNegative(p, b);
  if (negative !== tidy(p.negative)) g[4].inputs.text = [negative, avoidWords(p)].filter(Boolean).join(", ");
  return g;
}

// 私处修复只在 NSFW 开关打开时用新做法
export const privateFix = (b) => Boolean(b.nsfw) && Object.hasOwn(PRIVATE, b.kind);
// 私处修复的三档，顺序和界面上的 轻修 / 标准 / 重画 一样
export const PRIVATE_TIERS = [
  { name: "轻修", denoise: 0.35, spread: 6, about: "保留形状、位置和方向，只清理边缘、统一颜色和皮肤质感、增加细节",
    words: ["seamless blending", "consistent skin tone", "clean edges"] },
  { name: "标准", denoise: 0.55, spread: 6, about: "保留大致位置和方向，修正轻微变形",
    words: ["correct anatomy", "seamless blending"] },
  { name: "重画", denoise: 0.9, spread: 12, about: "原来的地方是黑块、马赛克或完全变形时用", words: [] },
];
// 以前的私处修复没有档位，固定用 0.9，所以没有档位时按重画处理
export const privateTier = (b) => [0, 1, 2].includes(b.power) ? PRIVATE_TIERS[b.power] : PRIVATE_TIERS[2];
// 高清图比原来大，裁剪和边缘过渡也跟着放大
const privateScale = (b) => Math.max(1, Math.min(b.width, b.height) / 832);
const privateSpread = (b) => Math.round(12 * privateScale(b));

// 私处修复：至少裁 360×300，让模型看到更多周围画面；框很大时四周再留一圈
function privateArea(b) {
  const scale = privateScale(b);
  const margin = Math.max(privateSpread(b) * 2, Math.round(Math.max(b.w, b.h) * 0.15));
  const w = Math.min(b.width, Math.max(Math.round(360 * scale), b.w + margin * 2));
  const h = Math.min(b.height, Math.max(Math.round(300 * scale), b.h + margin * 2));
  // 以用户的框为中心，靠近图片边缘时往里挪
  const x = Math.min(Math.max(Math.round(b.x + b.w / 2 - w / 2), 0), b.width - w);
  const y = Math.min(Math.max(Math.round(b.y + b.h / 2 - h / 2), 0), b.height - h);
  const area = Math.min(Math.max(w * h, 1e6), 1.9e6);
  const k = Math.sqrt(area / (w * h)), whole64 = (v) => Math.max(Math.round(v * k / 64), 4) * 64;
  return { x, y, w, h, toW: whole64(w), toH: whole64(h), k };
}

// 把用户框住的地方做成遮罩：往外扩一点，扩出来的这一圈做羽化，框里面仍然修满
function privateMask(g, b, a) {
  // 轻修和标准只往外扩一点，羽化也更窄，周围皮肤保持不变
  const spread = Math.round(privateTier(b).spread * privateScale(b));
  const x = Math.max(b.x - spread, a.x), y = Math.max(b.y - spread, a.y);
  const right = Math.min(b.x + b.w + spread, a.x + a.w), bottom = Math.min(b.y + b.h + spread, a.y + a.h);
  g[80] = { class_type: "SolidMask", inputs: { value: 0, width: a.w, height: a.h } };
  g[81] = { class_type: "SolidMask", inputs: { value: 1, width: right - x, height: bottom - y } };
  // 贴着整张图片边缘的一侧不羽化，免得边缘修不到
  g[82] = { class_type: "FeatherMask", inputs: { mask: ["81", 0],
    left: b.x <= 0 ? 0 : b.x - x, top: b.y <= 0 ? 0 : b.y - y,
    right: b.x + b.w >= b.width ? 0 : right - b.x - b.w,
    bottom: b.y + b.h >= b.height ? 0 : bottom - b.y - b.h } };
  g[83] = { class_type: "MaskComposite", inputs: { destination: ["80", 0], source: ["82", 0], x: x - a.x, y: y - a.y, operation: "add" } };
  g[84] = { class_type: "SetLatentNoiseMask", inputs: { samples: ["63", 0], mask: ["83", 0] } };
  g[64].inputs.latent_image = ["84", 0];
  // 贴回原图也用同一个遮罩，框外面保持原样
  delete g[67];
  delete g[68];
  g[69].inputs.mask = ["83", 0];
}

// 真正拿去重画的那块：比框四周多带一圈，让模型看得到周围，这一圈也用来柔和过渡，框里面就能修满。
// 返回裁哪里、放大到多大（64 的倍数）、放大几倍
// 逻辑重修：以上一次的框为中心，裁出大约 576 见方，好把两人的胯部和大腿都包进去
const LOGIC_DENOISE = 0.45;   // 中等强度，0.4 和 0.5 之间
const logicFix = (b) => b.kind === "logic";
// 上一次是私处修复，并且 NSFW 开关开着，才用私处那套逻辑重修；其他情况用原图的提示词做融合
const privateLogic = (b) => logicFix(b) && Boolean(b.nsfw) && b.logicFrom === "private";
function logicArea(b) {
  const scale = Math.max(1, Math.min(b.width, b.height) / 832);
  // 通用模式：边长约为上次框长边的 1.6 倍，限制在 384 到 768 之间；框本身更大时至少包住框
  if (!privateLogic(b)) {
    const want = Math.round(Math.max(b.w, b.h) * 1.6);
    const side = Math.min(Math.max(want, Math.round(384 * scale)), Math.round(768 * scale));
    const w = Math.min(b.width, Math.max(side, b.w));
    const h = Math.min(b.height, Math.max(side, b.h));
    const x = Math.min(Math.max(Math.round(b.x + b.w / 2 - w / 2), 0), b.width - w);
    const y = Math.min(Math.max(Math.round(b.y + b.h / 2 - h / 2), 0), b.height - h);
    const k = 1024 / Math.max(w, h), whole64 = (v) => Math.max(Math.round(v * k / 64), 4) * 64;
    return { x, y, w, h, toW: whole64(w), toH: whole64(h), k };
  }
  const side = Math.round(576 * scale);
  const w = Math.min(b.width, Math.max(side, b.w));
  const h = Math.min(b.height, Math.max(side, b.h));
  const x = Math.min(Math.max(Math.round(b.x + b.w / 2 - w / 2), 0), b.width - w);
  const y = Math.min(Math.max(Math.round(b.y + b.h / 2 - h / 2), 0), b.height - h);
  const area = Math.min(Math.max(w * h, 1e6), 1.9e6);
  const k = Math.sqrt(area / (w * h)), whole64 = (v) => Math.max(Math.round(v * k / 64), 4) * 64;
  return { x, y, w, h, toW: whole64(w), toH: whole64(h), k };
}

// 逻辑重修的遮罩盖住整个裁剪区域，四周大羽化，让新画的部分和周围的身体、光影接上
function logicMask(g, b, a) {
  const feather = Math.round(48 * Math.max(1, Math.min(b.width, b.height) / 832));
  const side = (gap) => gap > 0 ? Math.min(feather, Math.max(8, Math.floor(Math.min(a.w, a.h) / 3))) : 0;
  g[80] = { class_type: "SolidMask", inputs: { value: 1, width: a.w, height: a.h } };
  g[82] = { class_type: "FeatherMask", inputs: { mask: ["80", 0],
    left: side(a.x), top: side(a.y),
    right: side(b.width - a.x - a.w), bottom: side(b.height - a.y - a.h) } };
  g[84] = { class_type: "SetLatentNoiseMask", inputs: { samples: ["63", 0], mask: ["82", 0] } };
  g[64].inputs.latent_image = ["84", 0];
  delete g[67];
  delete g[68];
  g[69].inputs.mask = ["82", 0];
}

// 通用模式的环形遮罩：重点重画上次框边缘内外的一圈，也就是接缝所在
// 框中间约 70% 的区域不重画；从那里往外逐渐到 1，框边缘附近为 1，再往外到裁剪边缘逐渐到 0
function ringMask(g, b, a) {
  const gap = (v) => Math.max(0, Math.round(v));
  const innerW = Math.max(1, Math.round(b.w * 0.7)), innerH = Math.max(1, Math.round(b.h * 0.7));
  const innerX = Math.round(b.x + (b.w - innerW) / 2) - a.x, innerY = Math.round(b.y + (b.h - innerH) / 2) - a.y;
  // 中间那块往外过渡的宽度，大约是框到 70% 内框之间的距离
  const innerFeather = Math.max(2, Math.round(Math.min(b.w - innerW, b.h - innerH) / 2));
  g[80] = { class_type: "SolidMask", inputs: { value: 1, width: a.w, height: a.h } };
  // 外侧：从裁剪边缘往里过渡，到上次框的边缘达到 1
  g[82] = { class_type: "FeatherMask", inputs: { mask: ["80", 0],
    left: gap(b.x - a.x), top: gap(b.y - a.y),
    right: gap(a.x + a.w - b.x - b.w), bottom: gap(a.y + a.h - b.y - b.h) } };
  g[85] = { class_type: "SolidMask", inputs: { value: 1, width: innerW, height: innerH } };
  g[86] = { class_type: "FeatherMask", inputs: { mask: ["85", 0], left: innerFeather, top: innerFeather, right: innerFeather, bottom: innerFeather } };
  g[83] = { class_type: "MaskComposite", inputs: { destination: ["82", 0], source: ["86", 0], x: innerX, y: innerY, operation: "subtract" } };
  g[84] = { class_type: "SetLatentNoiseMask", inputs: { samples: ["63", 0], mask: ["83", 0] } };
  g[64].inputs.latent_image = ["84", 0];
  delete g[67];
  delete g[68];
  g[69].inputs.mask = ["83", 0];
}

export function fixArea(b) {
  if (logicFix(b)) return logicArea(b);
  if (privateFix(b)) return privateArea(b);
  const more = Math.round(Math.max(b.w, b.h) * 0.15);
  const x = Math.max(b.x - more, 0), y = Math.max(b.y - more, 0);
  const w = Math.min(b.x + b.w + more, b.width) - x, h = Math.min(b.y + b.h + more, b.height) - y;
  const area = Math.min(Math.max(w * h, 1024 * 1024), 1.9e6);   // 至少一百万像素，太大了 4G 显存吃不消
  const k = Math.sqrt(area / (w * h)), whole64 = (v) => Math.max(Math.round(v * k / 64), 4) * 64;
  return { x, y, w, h, toW: whole64(w), toH: whole64(h), k };
}

// b：kind 修哪里（face 是脸和头发、hand、leg、body、back、penis、pussy、nipples、union、whole），nsfw 是“成人内容”开着，框的位置 { x, y, w, h }，原图大小 { width, height }，
// who 修第几个角色（从 0 数，-1 是不选），power 重画多少（0 到 2）
export function buildFix(p, name, b, seed) {
  p = upgrade(p);
  if (b.kind === "whole") return buildWholeFix(p, name, b, seed);
  // 背景跟人没关系，不挂 LoRA，免得又画出一个人
  const { lora: own, strength: power } = b.kind === "back" ? { lora: "", strength: 0 } : repairer(p, b);
  // 私处修复一律不加载 LoRA；选了角色的话，只带上这个角色的相关描述
  const lora = b.kind === "back" || privateFix(b) || logicFix(b) ? "" : own;
  const last = lora ? "2" : "1";
  // 逻辑重修沿用结合处那套从原图提取的词，再加上解剖一致的词
  const words = privateLogic(b) ? partWords(p, { ...b, kind: "union", nsfw: true }) : partWords(p, b);
  // 其他部位或没有记录：用原图的正面提示词，加上融合用的中性词
  const text = privateLogic(b) ? [...words.text, "correct anatomy", "anatomically correct"]
    : logicFix(b) ? [...tidy(positivePrompt(p)).split(", ").filter(Boolean), "seamless blending", "consistent lighting"]
    : privateFix(b) ? [...words.text, ...privateTier(b).words] : words.text;
  const avoid = privateLogic(b)
    ? [...words.avoid, "extra penis", "disembodied penis", "floating", "disconnected", "bad anatomy", "extra testicles"]
    : words.avoid;
  const negative = logicFix(b) && !privateLogic(b)
    ? [tidy(p.negative), avoidWords(p)]
    : [fixNegative(p, b), avoidWords(p), ...avoid];
  // 逻辑重修补上的负面词，前面已经有的不再重复
  if (privateLogic(b)) {
    const seen = new Set();
    const kept = [];
    for (const piece of negative) {
      for (const word of tidy(piece).split(", ").filter(Boolean)) {
        const key = word.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        kept.push(word);
      }
    }
    negative.splice(0, negative.length, kept.join(", "));
  }
  // 私处补的防文字、水印的词，负面词里已经有了就不重复
  if (b.nsfw && Object.hasOwn(PRIVATE, b.kind)) {
    const had = new Set(tidy(negative.slice(0, 2).join(", ")).toLowerCase().split(", "));
    negative.splice(2, avoid.length, ...avoid.filter((w) => !["text", "watermark", "signature"].includes(w) || !had.has(w)));
  }
  const a = fixArea(b), clip = [last, 1], vae = ["1", 2];
  const tiles = { tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 };
  const g = {
    1: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: p.ckpt } },
    3: { class_type: "CLIPTextEncode", inputs: { clip, text: [...new Set(mend(text))].join(", ") } },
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
  if (privateFix(b)) {
    // 私处修复按所选档位决定重画强度，并且只重画遮罩里的区域
    g[64].inputs.denoise = privateTier(b).denoise;
    privateMask(g, b, a);
  }
  if (logicFix(b)) {
    // 逻辑重修用中等强度。私处模式遮罩盖住扩大后的整块并大羽化；通用模式用环形遮罩
    g[64].inputs.denoise = LOGIC_DENOISE;
    if (privateLogic(b)) logicMask(g, b, a);
    else ringMask(g, b, a);
  }
  if (b.kind === "back" && b.cutout) keepPeople(g, b, a);
  if (lora) g[2] = { class_type: "LoraLoader", inputs: { model: ["1", 0], clip: ["1", 1], lora_name: lora, strength_model: power, strength_clip: power } };
  return g;
}

// 修背景时把人遮住：先在整张图上认出人，往外留几个像素，剩下的才是能重画的地方。
// 重画和贴回原图都用它，所以人用的是原图的像素。b.cutout 是认人用的模型，没有就不遮
function keepPeople(g, b, a) {
  const room = Math.round(4 * Math.max(1, Math.min(b.width, b.height) / 832));
  g[90] = { class_type: "LoadBackgroundRemovalModel", inputs: { bg_removal_name: b.cutout } };
  g[91] = { class_type: "RemoveBackground", inputs: { bg_removal_model: ["90", 0], image: ["60", 0], resolution: 1024 } };
  g[92] = { class_type: "GrowMask", inputs: { mask: ["91", 0], expand: room, tapered_corners: true } };
  g[93] = { class_type: "CropMask", inputs: { mask: ["92", 0], x: a.x, y: a.y, width: a.w, height: a.h } };
  g[94] = { class_type: "InvertMask", inputs: { mask: ["93", 0] } };
  g[95] = { class_type: "SetLatentNoiseMask", inputs: { samples: ["63", 0], mask: ["94", 0] } };
  g[64].inputs.latent_image = ["95", 0];
  g[96] = { class_type: "MaskComposite", inputs: { destination: ["68", 0], source: ["94", 0], x: 0, y: 0, operation: "multiply" } };
  g[69].inputs.mask = ["96", 0];
}


// 从图片保存的工作流里找出上一次区域修复的框。整张修复和普通出图没有框，返回空
// 私处修复留下 SetLatentNoiseMask 和 MaskComposite；逻辑重修留下 SetLatentNoiseMask，但没有 MaskComposite
// 常规局部修复没有 SetLatentNoiseMask，框可以从裁剪位置和羽化宽度算回来
export function previousRepair(graph) {
  if (!graph || typeof graph !== "object") return null;
  const nodes = Object.values(graph);
  const crop = nodes.find((n) => n.class_type === "ImageCrop");
  if (!crop) return null;
  const c = crop.inputs;
  const noise = nodes.find((n) => n.class_type === "SetLatentNoiseMask");
  const placed = nodes.find((n) => n.class_type === "MaskComposite");
  // 通用逻辑重修的环形遮罩用 subtract 合成，外侧羽化宽度就是裁剪边缘到上次框边缘的距离
  // 修背景时遮住人用的是 multiply，框的算法一样
  if (noise && placed && ["subtract", "multiply"].includes(placed.inputs.operation)) {
    const outer = graph[placed.inputs.destination?.[0]];
    const f = outer?.class_type === "FeatherMask" ? outer.inputs : {};
    const left = Number(f.left) || 0, top = Number(f.top) || 0, right = Number(f.right) || 0, bottom = Number(f.bottom) || 0;
    return { box: { x: c.x + left, y: c.y + top, w: Math.max(c.width - left - right, 1), h: Math.max(c.height - top - bottom, 1) }, from: "other" };
  }
  if (noise && placed) {
    const rect = graph[placed.inputs.source?.[0]];
    const solid = rect?.class_type === "FeatherMask" ? graph[rect.inputs.mask?.[0]] : rect;
    const w = solid?.inputs?.width ?? c.width, h = solid?.inputs?.height ?? c.height;
    const x = c.x + (placed.inputs.x ?? 0), y = c.y + (placed.inputs.y ?? 0);
    if (rect?.class_type === "FeatherMask") {
      // 扣掉 privateMask 往外扩的一圈：轻修和标准 6 像素，重画和没有档位的旧图 12 像素，大图按比例放大
      // 构建时把每一边实际扩的像素记在羽化宽度里；贴着图片边缘的一边是 0，靠近边缘的一边只扩到边缘
      const f = rect.inputs;
      const left = Number(f.left) || 0, top = Number(f.top) || 0, right = Number(f.right) || 0, bottom = Number(f.bottom) || 0;
      return { box: { x: x + left, y: y + top, w: Math.max(w - left - right, 1), h: Math.max(h - top - bottom, 1) }, from: "private" };
    }
    return { box: { x, y, w, h }, from: "private" };
  }
  if (noise) {
    const text = nodes.filter((n) => n.class_type === "CLIPTextEncode").map((n) => n.inputs.text ?? "").join(", ");
    const from = text.includes("anatomically correct") && !text.includes("seamless blending") ? "private" : "other";
    return { box: { x: c.x, y: c.y, w: c.width, h: c.height }, from };
  }
  const feather = graph["68"]?.class_type === "FeatherMask" ? graph["68"] : nodes.find((n) => n.class_type === "FeatherMask");
  const f = feather?.inputs ?? {};
  const left = Number(f.left) || 0, top = Number(f.top) || 0, right = Number(f.right) || 0, bottom = Number(f.bottom) || 0;
  return { box: { x: c.x + left, y: c.y + top, w: Math.max(c.width - left - right, 1), h: Math.max(c.height - top - bottom, 1) }, from: "other" };
}

// 读 LoRA 旁边的 .txt。认“触发词：”“特征词：”“强度：”“不要：”，没写这些就整段当角色词。
// 一个 LoRA 有几套衣服时，每套前面单独一行写 [名字]
// 另外认一行“名称：”，是 LoRA 在页面上显示的名字，不算提示词
const TITLE = /^[ \t\uFEFF]*(?:显示名称|名称|名字)[ \t]*[:：][ \t]*(.*?)[ \t]*\r?$/m;
export const noteTitle = (text) => (text?.match(TITLE)?.[1] ?? "").slice(0, 30);

export function parseNote(text) {
  text = text.replace(TITLE, "");
  const parts = text.split(/^[ \t\uFEFF]*[\[【]([^\]】\r\n]+)[\]】][ \t]*\r?$/m);
  const base = parseSet(parts[0]);
  const sets = [];
  for (let i = 1; i < parts.length; i += 2) {
    const set = parseSet(parts[i + 1]);
    sets.push({ name: parts[i].trim(), words: set.words, strength: set.strength ?? base.strength, avoid: set.avoid || base.avoid });
  }
  // 没分套的，自动分出两种换装：都去掉衣服的词，一种留头饰，一种连头饰也去掉
  if (!sets.length && base.words) {
    const body = base.words.split(", ").filter((w) => !CLOTHES.test(spaced(w))).join(", ");
    // 去掉的词同时放进“不要”，强度就能高一点，脸和发色不容易走样
    const without = (words) => [base.avoid, ...base.words.split(", ").filter((w) => !words.split(", ").includes(w))].filter(Boolean).join(", ");
    sets.push({ name: "原装", words: base.words, strength: base.strength, avoid: base.avoid });
    const bare = body.split(", ").filter((w) => !HEADWEAR.test(spaced(w))).join(", ");
    if (bare !== body) sets.push({ name: "换装 留头饰", words: body, strength: Math.min(base.strength ?? 0.8, 0.75), avoid: without(body) });
    sets.push({ name: "彻底换装", words: bare, strength: Math.min(base.strength ?? 0.8, 0.75), avoid: without(bare) });
  }
  return { ...base, sets };
}

// txt 里写的触发词，几套衣服的合在一起
export const triggers = (text) => [...(text ?? "").matchAll(/^[ \t\uFEFF]*(?:触发词|trigger(?: words?)?)[ \t]*[:：][ \t]*(.+)$/gim)].flatMap((m) => tidy(m[1]).split(", "));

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
