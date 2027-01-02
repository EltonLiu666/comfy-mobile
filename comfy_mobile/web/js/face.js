// 修复：局部精修是框住一块，放大重画再贴回原图；全局修复是整张重画一遍
import { on } from "./features.js";
import { names } from "./roles.js";
import { scale } from "./zoom.js";
import { fixArea, people, PRIVATE, privateTier, upgrade } from "./workflow.js";

const $ = (id) => document.getElementById(id);
const chosen = (id) => $(id).querySelector(":checked").value;
const whole = () => chosen("faceMode") === "whole";
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

const LEAST = 64;    // 框最小多少像素（原图）
const NEAR = 26;     // 离角多近算按住了角（屏幕）
const TAP = 8;       // 手指动得比这少就算点一下
const SIZES = { face: 0.32, hand: 0.2, leg: 0.4, body: 0.45, back: 0.4, penis: 0.18, pussy: 0.16, nipples: 0.14, union: 0.2 };   // 点一下时框多大，占短边几成

let use = {};        // 外面给的 start(选项)，返回要显示的错误，成功返回空
let shot = null;     // 正在修的那张，null 就是没在修
let box = null;      // 框的位置 { x, y, w, h }，原图像素
let cutout = "";     // 认人用的模型，有它修背景时就不会动到人
let saved = null;    // 手指按下去之前的框，变成双指缩放时退回去
let drag = null;     // 手指正在做什么
let group = "normal";                 // 选中的是哪一类：normal、private、back、logic，空着是都收着
let last = { normal: "face", private: "penis" };   // 每一类上次选的部位
let manual = { normal: null, private: null };      // 手动选的角色，-1 是不选；null 是自动
let powers = { normal: 1, private: 1 };            // 常规修复和私处修复各记各的档位，默认都是标准
const powerGroup = () => !whole() && isPrivate(kindNow()) ? "private" : "normal";
let logic = false;   // 正在做逻辑重修
let previous = null;   // 上一次区域修复：{ box, from }，from 是 private 或 other；没有记录就是 null
let logicTouched = false;   // 进入逻辑重修后，用户自己改过框

const full = () => ({ W: $("big").naturalWidth, H: $("big").naturalHeight });

// 图片在屏幕上实际占的位置，四周可能有留白
function shown() {
  const r = $("big").getBoundingClientRect(), { W, H } = full();
  const k = Math.min(r.width / W, r.height / H);
  return { left: r.left + (r.width - W * k) / 2, top: r.top + (r.height - H * k) / 2, w: W * k, h: H * k, k };
}

// 手指的位置换成原图像素，不会超出图片
function at(e) {
  const s = shown(), { W, H } = full();
  return { x: clamp((e.clientX - s.left) / s.k, 0, W), y: clamp((e.clientY - s.top) / s.k, 0, H) };
}

// 两个对角围成的框，太小就撑到最小
function between(a, b) {
  const { W, H } = full();
  const span = (p, q, all) => {
    const size = Math.max(Math.abs(q - p), LEAST);
    return [clamp(q < p ? p - size : p, 0, all - size), size];
  };
  const [x, w] = span(a.x, b.x, W), [y, h] = span(a.y, b.y, H);
  return { x, y, w, h };
}

function around(p) {
  const { W, H } = full(), size = Math.max(Math.min(W, H) / scale() * SIZES[kindNow()], LEAST);   // 放大了看的时候，点一下的框也小一些
  return { x: clamp(p.x - size / 2, 0, W - size), y: clamp(p.y - size / 2, 0, H - size), w: size, h: size };
}

const corners = (b) => [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]];

// 按下去的地方：角上是改大小，框里是移动，框外是重新画
function grab(e) {
  if (!logic && folded()) { drag = null; return; }
  const p = at(e), from = { x: e.clientX, y: e.clientY };
  if (box) {
    const k = shown().k, near = Math.min(NEAR, Math.max(Math.min(box.w, box.h) * k / 3, 12));
    const inside = p.x > box.x && p.x < box.x + box.w && p.y > box.y && p.y < box.y + box.h;
    const far = corners(box).map(([x, y]) => Math.hypot(p.x - x, p.y - y) * k);
    const i = far.indexOf(Math.min(...far));
    // 框外面按角可以宽松些，框里面留出地方给移动
    if (far[i] < (inside ? near : NEAR)) {
      const [x, y] = corners(box)[3 - i], [cx, cy] = corners(box)[i];
      return { does: "size", fixed: { x, y }, off: { x: cx - p.x, y: cy - p.y }, from };
    }
    if (inside) return { does: "move", off: { x: box.x - p.x, y: box.y - p.y }, from };
  }
  return { does: "new", start: p, from };
}

function moved(e) {
  if (!drag) return;
  const p = at(e), { W, H } = full();
  if (Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y) >= TAP) drag.real = true;
  if (!drag.real) return;
  if (drag.does === "new") box = between(drag.start, p);
  if (logic) logicTouched = true;
  if (drag.does === "size") box = between(drag.fixed, { x: clamp(p.x + drag.off.x, 0, W), y: clamp(p.y + drag.off.y, 0, H) });
  if (drag.does === "move") Object.assign(box, { x: clamp(p.x + drag.off.x, 0, W - box.w), y: clamp(p.y + drag.off.y, 0, H - box.h) });
  draw();
}

const isPrivate = (kind) => Object.hasOwn(PRIVATE, kind);
const kindNow = () => {
  const kind = document.querySelector('input[name="faceWhat"]:checked')?.value ?? "face";
  return isPrivate(kind) && !on("nsfw") ? "face" : kind;
};
const folded = () => on("nsfw") && !whole() && !group;
const many = () => shot.params.others.length > 0;
const category = () => isPrivate(kindNow()) ? "private" : "normal";

// 多人都显示；单人有 LoRA 也显示，可以选“不选”。背景不选人
const asks = () => !whole() && kindNow() !== "back" && (many() || Boolean(people(shot.params)[0].lora));

// 按站位分开画的，看框在哪一块就知道是谁
function autoWho() {
  const p = shot.params;
  if (!box || !p.apart) return 0;
  const { W } = full(), x = Math.floor(box.x), w = Math.floor(box.w);
  const slot = Math.min(Math.floor((x + w / 2) / W * p.order.length), p.order.length - 1);
  return p.order[slot];
}

function whoNow() {
  if (kindNow() === "back") return autoWho();
  const c = category();
  if (manual[c] !== null && asks()) return manual[c];
  return c === "private" ? -1 : autoWho();
}

function syncWho() {
  const who = whoNow();
  for (const input of $("faceWho").querySelectorAll("input")) input.checked = Number(input.value) === who;
}

// 送去修的选项
function options() {
  const { W, H } = full();
  // 成人内容开没开，只放进修图的选项里，不写进图片存的参数
  if (logic) {
    const b = Object.fromEntries(Object.entries(box ?? { x: 0, y: 0, w: 0, h: 0 }).map(([k, v]) => [k, Math.floor(v)]));
    // 只有上一次是私处修复、并且开关开着，才走私处那套；否则用原图提示词融合
    const logicFrom = on("nsfw") && previous?.from === "private" ? "private" : "other";
    return { kind: "logic", width: W, height: H, power: 1, nsfw: on("nsfw"), logicFrom, ...b, who: -1 };
  }
  const kind = whole() ? "whole" : kindNow();
  const all = { kind, width: W, height: H, power: Number(chosen("facePower")), nsfw: on("nsfw") };
  if (whole()) return all;
  const b = Object.fromEntries(Object.entries(box).map(([k, v]) => [k, Math.floor(v)]));
  if (kind === "back") b.cutout = cutout;
  return { ...all, ...b, who: whoNow() };
}

const backHint = (times) => (cutout ? "人会自动避开，只重画背景，可以放心框大一点"
  : `${times < 1.3 ? "" : `会放大 ${times.toFixed(1)} 倍重画，`}框里有人的话也会被改到，框的时候避开人`) + "。拖角改大小，拖中间移动";

function hint() {
  if (logic) {
    if (!box) return "在图上点一下，或者按住拖一个框，框住上次修好的地方";
    const area = fixArea(options());
    const found = previous?.box ? "已找到上次修复的框。" : "";
    return found + "会修周围 " + area.w + "×" + area.h + " 的范围，强度 0.45，不加载 LoRA。拖角改大小，拖中间移动";
  }
  if (whole()) return "整张重画一遍，更细更清楚，小地方会有点变化。比局部慢";
  if (folded()) return "先选“常规身体”、“私处”、“背景”或“逻辑重修”";
  if (!box) return "在图上点一下，或者按住拖一个框";
  const o = options(), area = fixArea(o), times = area.k;
  const who = o.kind === "back" ? "" : o.who === -1 ? "，不选角色" : many() ? "，修的是 " + names(shot.params)[o.who] : "";
  // 私处修复说明裁剪范围和所选档位
  if (isPrivate(o.kind)) {
    const tier = privateTier(o);
    return tier.name + "：" + tier.about + "。参考周围 " + area.w + "×" + area.h + " 的范围，只重画框里，强度 " + tier.denoise + "，不加载 LoRA" + who + "。拖角改大小，拖中间移动";
  }
  if (o.kind === "back") return backHint(times);
  return times < 1.3 ? "框太大，放大不了多少，收小一点更清楚" + who : "会放大 " + times.toFixed(1) + " 倍重画" + who + "。拖角改大小，拖中间移动";
}

// 选项收起来以后，用一行字说明现在选的是什么
function summary() {
  const name = (id) => $(id).querySelector(":checked").closest("label").textContent.trim();
  if (whole()) return ["全局修复", name("facePower")].join(" · ");
  const part = logic ? "逻辑重修" : folded() ? "还没选要修哪里" : document.querySelector('input[name="faceWhat"]:checked').closest("label").textContent.trim();
  return [part, ...["faceWho", "facePower"].filter((id) => !$(id).hidden).map(name)].join(" · ");
}

// 收起或者展开选项，图片会跟着变大变小，框要重新对位
function tuck(away) {
  $("facePanel").classList.toggle("tucked", away);
  $("faceTuck").textContent = away ? "展开选项" : "收起选项";
  $("faceTuck").setAttribute("aria-expanded", String(!away));
  requestAnimationFrame(draw);
}

function draw() {
  if (!shot) return;
  const local = logic || !whole(), s = shown(), base = $("viewer").getBoundingClientRect();
  $("faceStage").hidden = !local;
  Object.assign($("faceStage").style, { left: `${s.left - base.left}px`, top: `${s.top - base.top}px`, width: `${s.w}px`, height: `${s.h}px` });
  $("faceBox").hidden = $("facePeek").hidden = !local || !box;
  $("faceFixGo").disabled = local && (!box || (!logic && folded()));
  $("faceFixGo").textContent = local && !logic && folded() ? "先选要修哪里" : local && !box ? "先框住要修的地方" : "开始修";
  $("faceText").textContent = hint();
  if (local) syncWho();
  $("faceSum").textContent = summary();
  if (!local || !box) return;
  Object.assign($("faceBox").style, { left: `${box.x * s.k}px`, top: `${box.y * s.k}px`, width: `${box.w * s.k}px`, height: `${box.h * s.k}px` });
  // 旁边的小窗放大显示框住的地方，手指挡住了也看得到
  const c = $("facePeek"), k = Math.min(c.width / box.w, c.height / box.h), pen = c.getContext("2d");
  pen.clearRect(0, 0, c.width, c.height);
  pen.drawImage($("big"), box.x, box.y, box.w, box.h, (c.width - box.w * k) / 2, (c.height - box.h * k) / 2, box.w * k, box.h * k);
}

// 切换局部、全局，或者换了部位
function pick() {
  const adult = on("nsfw");
  if (!adult) {
    group = "normal";
    if (isPrivate(document.querySelector('input[name="faceWhat"]:checked')?.value ?? "")) setKind("face");
  }
  $("facePanel").classList.toggle("adult", adult && !whole());
  $("faceLocal").hidden = whole();
  $("faceGroup").hidden = !adult;
  $("faceWhat").hidden = Boolean(adult && group !== "normal");
  $("facePrivate").hidden = !(adult && group === "private");
  // 开了 NSFW 时，背景、逻辑重修用分类那一排的按钮，部位列表里的藏起来
  for (const choice of $("faceWhat").querySelectorAll("[data-outside]")) choice.hidden = adult;
  for (const button of $("faceGroup").querySelectorAll("button")) {
    if (button.dataset.group === "logic") button.setAttribute("aria-pressed", String(logic));
    else if (button.dataset.group === "back") button.setAttribute("aria-pressed", String(!logic && group === "back"));
    else button.setAttribute("aria-expanded", String(!logic && button.dataset.group === group));
  }
  $("faceWho").hidden = logic || !asks();
  // 逻辑重修强度固定 0.45，隐藏轻修、标准、重画；其他修复仍显示档位
  $("facePower").hidden = logic;
  if (!logic) $("facePower").querySelectorAll("input")[powers[powerGroup()]].checked = true;
  syncWho();
  requestAnimationFrame(draw);   // 面板高度变了，图片会跟着缩放
}

function setKind(kind) {
  for (const input of document.querySelectorAll('input[name="faceWhat"]')) input.checked = input.value === kind;
}

export const active = () => Boolean(shot);

export function open(target) {
  logic = false;
  previous = null;
  logicTouched = false;
  $("faceMode").hidden = false;
  shot = { ...target, params: upgrade(target.params) };
  box = drag = null;
  group = on("nsfw") ? "" : "normal";
  last = { normal: "face", private: "penis" };
  manual = { normal: null, private: null };
  powers = { normal: 1, private: 1 };
  $("faceMode").querySelector("input").checked = true;
  setKind("face");
  const choices = [...names(shot.params).map((name, i) => [name, i]), ["不选", -1]];
  $("faceWho").replaceChildren(...choices.map(([name, i]) => {
    const label = document.createElement("label");
    label.title = name;
    label.append(Object.assign(document.createElement("input"), { type: "radio", name: "faceWho", value: i, checked: !i }), Object.assign(document.createElement("span"), { textContent: name }));
    return label;
  }));
  $("faceWho").classList.toggle("crowded", choices.length > 4);
  $("facePower").querySelectorAll("input")[1].checked = true;
  $("viewActions").hidden = true;
  $("facePanel").hidden = false;
  tuck(false);   // 刚打开要先选修哪里
  pick();
}

// 打开修复面板后，从这张图保存的工作流里读到的上一次修复
export function setPrevious(found) {
  previous = found;
  if (logic && found?.box && !logicTouched && !box) box = { ...found.box };
  if (logic) draw();
}

function enterLogic() {
  logic = true;
  logicTouched = false;
  group = "logic";
  if (previous?.box) box = { ...previous.box };
  pick();
}

function leaveLogic() {
  logic = false;
}

export function setCutout(name) { cutout = name; draw(); }

// 图片缩放或挪动了，框跟着对位
export const refresh = () => draw();

// 又来一根手指，是要缩放：刚才那下不算画框
export function letGo() {
  if (!drag) return;
  drag = null;
  box = saved;
  draw();
}

export function close() {
  logic = false;
  $("faceMode").hidden = false;
  shot = box = drag = null;
  $("viewActions").hidden = false;
  $("facePanel").hidden = $("faceStage").hidden = true;
}

export function start(actions) {
  use = actions;
  const stage = $("faceStage");
  stage.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || !$("big").naturalWidth) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    saved = box && { ...box };
    drag = grab(e);
  });
  stage.addEventListener("pointermove", (e) => { if (drag && e.isPrimary) moved(e); });
  stage.addEventListener("pointerup", (e) => {
    if (!drag || !e.isPrimary) return;
    if (drag && !drag.real && drag.does === "new") { box = around(drag.start); if (logic) logicTouched = true; draw(); }
    drag = null;
  });
  stage.addEventListener("pointercancel", () => { drag = null; });
  $("faceMode").onchange = () => { if (whole()) leaveLogic(); pick(); };
  $("facePower").onchange = () => {
    powers[powerGroup()] = Number(chosen("facePower"));
    draw();
  };
  $("faceWhat").onchange = $("facePrivate").onchange = (e) => {
    if (e.target.value === "logic") { enterLogic(); return; }
    leaveLogic();
    last[isPrivate(e.target.value) ? "private" : "normal"] = e.target.value;
    pick();
  };
  // 用 click：自动选中的那个人再点一次，也算手动选了
  $("faceWho").onclick = (e) => {
    if (e.target.name === "faceWho") manual[category()] = Number(e.target.value);
    pick();
  };
  // 点一类就展开，再点同一类就收起来
  $("faceGroup").onclick = (e) => {
    const button = e.target.closest("button[data-group]");
    if (!button) return;
    const want = button.dataset.group;
    if (want === "logic") {
      if (logic) { logic = false; group = ""; }
      else enterLogic();
      pick();
      return;
    }
    leaveLogic();
    group = group === want ? "" : want;
    if (group) setKind(last[group] ?? group);   // 背景只有一种，直接选中
    pick();
  };
  $("big").addEventListener("load", draw);
  addEventListener("resize", draw);
  $("faceTuck").onclick = () => tuck(!$("facePanel").classList.contains("tucked"));
  $("faceCancel").onclick = close;
  $("faceFixGo").onclick = async () => {
    if ((!logic && folded()) || ((logic || !whole()) && !box)) return;
    $("faceFixGo").disabled = true;
    const text = await use.start(shot, options());
    if (text) { $("faceText").textContent = text; $("faceFixGo").disabled = false; }
  };
}
