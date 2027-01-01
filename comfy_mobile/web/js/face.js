// 修复：局部精修是框住一块，放大重画再贴回原图；全局修复是整张重画一遍
import { on } from "./features.js";
import { names } from "./roles.js";
import { scale } from "./zoom.js";
import { fixArea, people, PRIVATE, privateTier, upgrade } from "./workflow.js";

const $ = (id) => document.getElementById(id);
// 私处修复的选项单独放一排，和常规部位共用 faceWhat 这个名字
const chosen = (id) => (id === "faceWhat" ? $("faceLocal") : $(id)).querySelector(":checked").value;
const isPrivate = (kind) => Object.hasOwn(PRIVATE, kind);
const privateNow = () => !whole() && isPrivate(chosen("faceWhat"));
const group = () => privateNow() ? "private" : "normal";
const privateLogic = () => logic() && on("nsfw") && Boolean(previous?.private);
const whole = () => chosen("faceMode") === "whole";
const logic = () => !whole() && chosen("faceWhat") === "logic";   // 只修上次的框和周围接不上的地方
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

const LEAST = 64;    // 框最小多少像素（原图）
const NEAR = 26;     // 离角多近算按住了角（屏幕）
const TAP = 8;       // 手指动得比这少就算点一下
const SIZES = { face: 0.32, hand: 0.2, leg: 0.4, body: 0.45, back: 0.4, logic: 0.32, penis: 0.18, pussy: 0.16, nipples: 0.14, union: 0.2 };   // 点一下时框多大，占短边几成

let use = {};        // 外面给的 start(选项)，返回要显示的错误，成功返回空
let shot = null;     // 正在修的那张，null 就是没在修
let box = null;      // 框的位置 { x, y, w, h }，原图像素
let manual = null;   // 手动选的角色，-1 是不选；null 是按框的位置自动认
let previous = null; // 这张图上次修的框
let privateManual = -1;   // 私处修复默认不选角色
let powers = { normal: 1, private: 1 };   // 常规修复和私处修复各记各的档位
let cutout = "";     // 认人用的模型，有它修背景时就不会动到人
let saved = null;    // 手指按下去之前的框，变成双指缩放时退回去
let drag = null;     // 手指正在做什么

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
  const { W, H } = full(), size = Math.max(Math.min(W, H) / scale() * SIZES[chosen("faceWhat")], LEAST);   // 放大了看的时候，点一下的框也小一些
  return { x: clamp(p.x - size / 2, 0, W - size), y: clamp(p.y - size / 2, 0, H - size), w: size, h: size };
}

const corners = (b) => [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]];

// 按下去的地方：角上是改大小，框里是移动，框外是重新画
function grab(e) {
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
  const p = at(e), { W, H } = full();
  if (Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y) >= TAP) drag.real = true;
  if (!drag.real) return;
  if (box) delete box.found;   // 自己动过了，就不是自动框上的
  if (drag.does === "new") box = between(drag.start, p);
  if (drag.does === "size") box = between(drag.fixed, { x: clamp(p.x + drag.off.x, 0, W), y: clamp(p.y + drag.off.y, 0, H) });
  if (drag.does === "move") Object.assign(box, { x: clamp(p.x + drag.off.x, 0, W - box.w), y: clamp(p.y + drag.off.y, 0, H - box.h) });
  draw();
}

const many = () => shot.params.others.length > 0;

// 背景和逻辑重修跟角色没关系；单人又没有 LoRA 的也没得选
const asks = () => !whole() && !logic() && chosen("faceWhat") !== "back" && (many() || Boolean(people(shot.params)[0].lora));

// 按站位分开画的，看框在哪一块就知道是谁
function autoWho() {
  const { order, apart } = shot.params;
  if (!box || !apart) return 0;
  return order[Math.min(Math.floor((box.x + box.w / 2) / full().W * order.length), order.length - 1)];
}
const whoNow = () => (logic() ? -1 : privateNow() ? (asks() ? privateManual : -1) : asks() ? manual ?? autoWho() : autoWho());

// 送去修的选项
function options() {
  const { W, H } = full();
  const all = { kind: whole() ? "whole" : chosen("faceWhat"), width: W, height: H, power: Number(chosen("facePower")) };
  // NSFW 开关关着时，送去修的选项和原来一样
  if (on("nsfw")) all.nsfw = true;
  if (whole()) return all;
  if (privateLogic()) all.logicFrom = "private";
  if (all.kind === "back") all.cutout = cutout;
  return { ...all, ...Object.fromEntries(["x", "y", "w", "h"].map((k) => [k, Math.floor(box[k])])), who: whoNow() };
}

const backHint = (times) => (cutout ? "人会自动避开，只重画背景，可以放心框大一点"
  : `${times < 1.3 ? "" : `会放大 ${times.toFixed(1)} 倍重画，`}框里有人的话也会被改到，框的时候避开人`) + "。拖角改大小，拖中间移动";

function hint() {
  if (whole()) return "整张重画一遍，更细更清楚，小地方会有点变化。比局部慢";
  if (!box) return logic() ? "修过的地方和周围接不上时用。框住上次修的地方" : "在图上点一下，或者按住拖一个框";
  if (privateLogic()) return (box.found ? "已框住上次私处修复的地方。" : "") + "会重画周围较大的一块，让修好的地方和周围接得上。拖角改大小，拖中间移动";
  if (logic()) return `${box.found ? "已框住上次修的地方。" : ""}会重画框边缘的一圈，让里外接得上。拖角改大小，拖中间移动`;
  const o = options(), times = fixArea(o).k;
  const who = !asks() ? "" : o.who === -1 ? "，不用角色的 LoRA" : many() ? `，修的是 ${names(shot.params)[o.who]}` : "";
  if (privateNow()) {
    const tier = privateTier(o);
    return tier.name + "：" + tier.about + "。强度 " + tier.denoise + "，不加载 LoRA。拖角改大小，拖中间移动";
  }
  if (o.kind === "back") return backHint(times);
  return times < 1.3 ? `框太大，放大不了多少，收小一点更清楚${who}` : `会放大 ${times.toFixed(1)} 倍重画${who}。拖角改大小，拖中间移动`;
}

// 选项收起来以后，用一行字说明现在选的是什么
function summary() {
  const name = (id) => $(id).querySelector(":checked").closest("label").textContent.trim();
  if (whole()) return ["全局修复", name("facePower")].join(" · ");
  const part = document.querySelector('input[name="faceWhat"]:checked').closest("label").textContent.trim();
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
  const local = !whole(), s = shown(), base = $("viewer").getBoundingClientRect();
  $("faceStage").hidden = !local;
  Object.assign($("faceStage").style, { left: `${s.left - base.left}px`, top: `${s.top - base.top}px`, width: `${s.w}px`, height: `${s.h}px` });
  $("faceBox").hidden = $("facePeek").hidden = !local || !box;
  $("faceFixGo").disabled = local && !box;
  $("faceFixGo").textContent = $("faceFixGo").disabled ? "先框住要修的地方" : "开始修";
  $("faceText").textContent = hint();
  for (const input of $("faceWho").querySelectorAll("input")) input.checked = Number(input.value) === whoNow();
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
  // 开关关着时不留私处选项
  if (!on("nsfw") && isPrivate(chosen("faceWhat"))) $("faceWhat").querySelector("input").checked = true;
  $("facePrivate").hidden = !on("nsfw");
  for (const input of $("facePower").querySelectorAll("input")) input.checked = Number(input.value) === powers[group()];
  $("faceLocal").hidden = whole();
  $("faceWho").hidden = !asks();
  $("facePower").hidden = logic();   // 强度是固定的
  requestAnimationFrame(draw);   // 面板高度变了，图片会跟着缩放
}

export const active = () => Boolean(shot);

// 选了逻辑重修，又还没框，就先框住上次修的地方
function useBefore() {
  if (logic() && !box && previous) box = { x: previous.x, y: previous.y, w: previous.w, h: previous.h, found: true };
}

// 上次修的框要从图片里读，晚一点才知道
export function found(target, before) {
  if (shot?.name !== target.name) return;
  previous = before;
  useBefore();
  draw();
}

export function open(target) {
  shot = { ...target, params: upgrade(target.params) };
  box = drag = manual = previous = null;
  privateManual = -1;
  powers = { normal: 1, private: 1 };
  for (const id of ["faceMode", "faceWhat"]) $(id).querySelector("input").checked = true;
  $("faceWho").replaceChildren(...[...names(shot.params), "不选"].map((name, i, all) => {
    const label = document.createElement("label");
    label.append(Object.assign(document.createElement("input"), { type: "radio", name: "faceWho", value: i === all.length - 1 ? -1 : i }), Object.assign(document.createElement("span"), { textContent: name }));
    return label;
  }));
  $("facePower").querySelectorAll("input")[1].checked = true;
  $("viewActions").hidden = true;
  $("facePanel").hidden = false;
  tuck(false);   // 刚打开要先选修哪里
  pick();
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
  shot = box = drag = previous = null;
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
    if (!drag.real && drag.does === "new") { box = around(drag.start); draw(); }
    drag = null;
  });
  stage.addEventListener("pointercancel", () => { drag = null; });
  $("faceMode").onchange = pick;
  $("facePower").onchange = () => { powers[group()] = Number(chosen("facePower")); draw(); };
  $("faceWhat").onchange = $("facePrivate").onchange = () => {
    if (box?.found && !logic()) box = null;   // 自动框上的，换别的部位就不算了
    useBefore();
    pick();
  };
  // 用 click：自动认出来的那个再点一次，也算手动选了
  $("faceWho").onclick = (e) => { if (e.target.name === "faceWho") { if (privateNow()) privateManual = Number(e.target.value); else manual = Number(e.target.value); draw(); } };
  $("big").addEventListener("load", draw);
  addEventListener("resize", draw);
  $("faceTuck").onclick = () => tuck(!$("facePanel").classList.contains("tucked"));
  $("faceCancel").onclick = close;
  $("faceFixGo").onclick = async () => {
    $("faceFixGo").disabled = true;
    const text = await use.start(shot, options());
    if (text) { $("faceText").textContent = text; $("faceFixGo").disabled = false; }
  };
}
