// 功能开关：第一次用只有正面词、负面词、LoRA 和画幅，其他在“设置”里一个个打开。
// 页面上带 data-needs="名字" 的东西，对应的功能关着就不显示。想加新功能，在这里添一行。
const $ = (id) => document.getElementById(id);

// reset：关掉时这些参数回到默认值，免得藏起来了还在生效；再打开会恢复
// used：这组参数有没有用到这个功能，“复用参数”时拿来判断要不要自动打开
export const LIST = [
  { group: "提示词" },
  { id: "tools", name: "快捷编辑", about: "一键复制、粘贴或清空提示词" },
  { id: "library", name: "提示词库", about: "保存常用提示词，并记录最近用过的 20 条，随时一键填入" },
  { id: "polish", beta: true, name: "智能润色", about: "自动补充画面细节，由你挑选后加入。首次使用需下载模型" },
  { group: "角色" },
  { id: "known", name: "内置角色", about: "搜索模型自带的角色，无需 LoRA", used: (p) => p.source === "known" || p.others?.some((r) => r.source === "known") },
  { id: "pair", name: "多人同框", about: "最多 4 个角色，分别设定 LoRA、服装和站位", reset: ["others", "order", "apart"], used: (p) => p.others.length > 0 },
  { group: "生成" },
  { id: "size", name: "画幅选择", about: "支持竖图、方图和横图。关闭时为竖图", reset: ["size"], used: (p, d) => p.size !== d.size },
  { id: "count", name: "批量出图", about: "一次生成 2、4 或 8 张。关闭时为 1 张", reset: ["count"] },
  { id: "hires", name: "高清重绘", about: "放大画面并补充细节，生成时间更长", reset: ["hires"], used: (p) => p.hires },
  { id: "seed", name: "锁定种子", about: "重复使用同一种子，方便对比不同提示词", reset: ["lock"], used: (p) => p.lock },
  { id: "params", name: "高级参数", about: "选择底模，调整步数、CFG 和种子", reset: ["steps", "cfg"], used: (p, d) => p.steps !== d.steps || p.cfg !== d.cfg },
  { group: "图片" },
  { id: "fix", beta: true, name: "图片修复", about: "框选局部精修，或对整张图片重绘" },
  { id: "reuse", name: "复用参数", about: "一键载入旧图的提示词和全部设置" },
  { id: "batch", name: "批量管理", about: "一次保存或删除多张图片" },
  { id: "cover", name: "快速隐藏", about: "" },
  { group: "其他" },
  // 只管 app 自带的内容：修复的部位和词、润色推荐的词、默认负面词。用户自己写的提示词、提示词库和出的图都不受影响
  { id: "nsfw", name: "启用NSFW", about: "修复可选私处部位，智能润色会推荐成人向的词，默认负面词不含 nsfw", own: true },
];
const ALL = LIST.filter((f) => f.id);
// own：默认关着，以前就在用的人全部打开时也不带上，“全部开启”也不碰它
const COMMON = ALL.filter((f) => !f.own);
const BASIC = ["size"];   // 精简模式留着的，也是新用户一开始有的

const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 存不了就算了 */ } };

// 以前就在用的人（存过参数）全部开着，跟原来一样；新来的是精简模式
const saved = read("features");
const active = new Set(Array.isArray(saved) ? saved : read("params") ? COMMON.map((f) => f.id) : BASIC);
write("features", [...active]);
let kept = read("featuresKept") ?? {};   // 关掉时收起来的参数
let use = {};                            // 外面给的 params()、defaults、changed(名字, 开没开, 要改的参数)

export const on = (id) => active.has(id);

function show() {
  for (const el of document.querySelectorAll("[data-needs]")) el.classList.toggle("off", !on(el.dataset.needs));
  for (const box of $("features").querySelectorAll("input")) box.checked = on(box.value);
  // 只开了“成人内容”不算用上了别的功能，提示还留着
  $("moreFeatures").hidden = [...active].some((id) => !BASIC.includes(id) && !ALL.find((f) => f.id === id)?.own);
}

function turn(f, want) {
  if (on(f.id) === want) return;
  let patch = {};
  if (want) {
    active.add(f.id);
    patch = kept[f.id] ?? {};
    delete kept[f.id];
  } else {
    active.delete(f.id);
    const p = use.params();
    if (f.reset) kept[f.id] = Object.fromEntries(f.reset.map((k) => [k, p[k]]));
    for (const k of f.reset ?? []) patch[k] = structuredClone(use.defaults[k]);
  }
  write("features", [...active]);
  write("featuresKept", kept);
  use.changed(f.id, want, patch);
}

// 这组参数用到了哪些关着的功能，都打开，返回名字
export function need(p) {
  const more = ALL.filter((f) => !on(f.id) && f.used?.(p, use.defaults));
  for (const f of more) {
    active.add(f.id);
    delete kept[f.id];   // 用这组新的，不要以前收起来的
  }
  write("features", [...active]);
  write("featuresKept", kept);
  show();
  return more.map((f) => f.name);
}

// 改一个功能的说明，比如开了应用锁之后
export const describe = (id, text) => { $("features").querySelector(`[value="${id}"]`).parentNode.querySelector("small").textContent = text; };

export function start(actions) {
  use = actions;
  $("features").replaceChildren(...LIST.map((f) => {
    if (f.group) return Object.assign(document.createElement("h3"), { textContent: f.group });
    const row = Object.assign(document.createElement("label"), { className: "switch" }), text = document.createElement("span");
    const name = Object.assign(document.createElement("b"), { textContent: f.name });
    if (f.beta) name.append(Object.assign(document.createElement("em"), { textContent: "测试版" }));
    text.append(name, Object.assign(document.createElement("small"), { textContent: f.about }));
    row.append(text, Object.assign(document.createElement("input"), { type: "checkbox", value: f.id }));
    return row;
  }));
  $("features").onchange = (e) => { turn(ALL.find((f) => f.id === e.target.value), e.target.checked); show(); };
  const every = (want) => { for (const f of ALL) turn(f, want(f.id)); show(); };
  $("featuresAll").onclick = () => every((id) => !ALL.find((f) => f.id === id).own || on(id));
  $("featuresNone").onclick = () => every((id) => BASIC.includes(id));
  $("settingsOpen").onclick = $("moreFeatures").onclick = () => { $("settings").showModal(); $("settings").focus(); };
  $("settingsClose").onclick = () => $("settings").close();
  show();
}
