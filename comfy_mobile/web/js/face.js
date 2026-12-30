// 修复：局部精修是框住一块，放大重画再贴回原图；全局修复是整张重画一遍
import { fixArea } from "./workflow.js";

const $ = (id) => document.getElementById(id);
const chosen = (id) => $(id).querySelector(":checked").value;
const whole = () => chosen("faceMode") === "whole";
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

const LEAST = 64;    // 框最小多少像素（原图）
const NEAR = 26;     // 离角多近算按住了角（屏幕）
const TAP = 8;       // 手指动得比这少就算点一下
const SIZES = { face: 0.32, hand: 0.2, leg: 0.4, hair: 0.4, body: 0.45, back: 0.4 };   // 点一下时框多大，占短边几成

let use = {};        // 外面给的 start(选项)，返回要显示的错误，成功返回空
let shot = null;     // 正在修的那张，null 就是没在修
let box = null;      // 框的位置 { x, y, w, h }，原图像素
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
  const { W, H } = full(), size = Math.min(W, H) * SIZES[chosen("faceWhat")];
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
  if (drag.does === "new") box = between(drag.start, p);
  if (drag.does === "size") box = between(drag.fixed, { x: clamp(p.x + drag.off.x, 0, W), y: clamp(p.y + drag.off.y, 0, H) });
  if (drag.does === "move") Object.assign(box, { x: clamp(p.x + drag.off.x, 0, W - box.w), y: clamp(p.y + drag.off.y, 0, H - box.h) });
  draw();
}

// 送去修的选项。双人分左右时，看框在哪边就知道是谁
function options() {
  const { W, H } = full(), p = shot.params;
  const all = { kind: whole() ? "whole" : chosen("faceWhat"), width: W, height: H, power: Number(chosen("facePower")) };
  if (whole()) return all;
  const b = Object.fromEntries(Object.entries(box).map(([k, v]) => [k, Math.floor(v)]));
  const right = b.x + b.w / 2 > W / 2;
  const second = asks() ? chosen("faceWho") === "2" : Boolean(p.lora2) && right === (p.side2 === "right");
  return { ...all, ...b, second };
}

// LoRA 的简称：取文件名里第一段像名字的，比如 AB-Name-Skin… 就是 Name。两个简称一样就用全名
function names() {
  const p = shot.params;
  const files = [p.source === "known" ? p.known?.zh || p.known?.tag || "" : p.lora, p.lora2].map((f) => (f ?? "").split(/[\\/]/).pop().replace(/\.safetensors$/i, ""));
  const short = files.map((f) => f.split(/[-_\s(（.]+/).find((w) => w.length > 2 && !/^\d+$/.test(w)) ?? f);
  const same = short[0].toLowerCase() === short[1].toLowerCase();
  return (same ? files : short).map((n, i) => n || `第${i ? "二" : "一"}个人`);
}

// 双人不分左右的，才要问修谁
const asks = () => Boolean(shot.params.lora2) && chosen("faceWhat") !== "back" && !["left", "right"].includes(shot.params.side2);

function hint() {
  if (whole()) return "整张重画一遍，更细更清楚，小地方会有点变化。比局部慢";
  if (!box) return "在图上点一下，或者按住拖一个框";
  const o = options(), times = fixArea(o).k;
  const who = shot.params.lora2 && o.kind !== "back" && !asks() ? `，修的是 ${names()[Number(o.second)]}` : "";
  return times < 1.3 ? `框太大，放大不了多少，收小一点更清楚${who}` : `会放大 ${times.toFixed(1)} 倍重画${who}。拖角改大小，拖中间移动`;
}

function draw() {
  if (!shot) return;
  const local = !whole(), s = shown(), base = $("viewer").getBoundingClientRect();
  $("faceStage").hidden = !local;
  Object.assign($("faceStage").style, { left: `${s.left - base.left}px`, top: `${s.top - base.top}px`, width: `${s.w}px`, height: `${s.h}px` });
  $("faceBox").hidden = $("facePeek").hidden = !local || !box;
  $("faceFixGo").disabled = local && !box;
  $("faceText").textContent = hint();
  if (!local || !box) return;
  Object.assign($("faceBox").style, { left: `${box.x * s.k}px`, top: `${box.y * s.k}px`, width: `${box.w * s.k}px`, height: `${box.h * s.k}px` });
  // 旁边的小窗放大显示框住的地方，手指挡住了也看得到
  const c = $("facePeek"), k = Math.min(c.width / box.w, c.height / box.h), pen = c.getContext("2d");
  pen.clearRect(0, 0, c.width, c.height);
  pen.drawImage($("big"), box.x, box.y, box.w, box.h, (c.width - box.w * k) / 2, (c.height - box.h * k) / 2, box.w * k, box.h * k);
}

// 切换局部、全局，或者换了部位
function pick() {
  $("faceLocal").hidden = whole();
  $("faceWho").hidden = whole() || !asks();
  requestAnimationFrame(draw);   // 面板高度变了，图片会跟着缩放
}

export const active = () => Boolean(shot);

export function open(target) {
  shot = target;
  box = drag = null;
  for (const id of ["faceMode", "faceWhat", "faceWho"]) $(id).querySelector("input").checked = true;
  $("faceWho").querySelectorAll("span").forEach((s, i) => { s.textContent = names()[i]; });
  $("facePower").querySelectorAll("input")[1].checked = true;
  $("viewActions").hidden = true;
  $("facePanel").hidden = false;
  pick();
}

export function close() {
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
    drag = grab(e);
  });
  stage.addEventListener("pointermove", (e) => { if (drag && e.isPrimary) moved(e); });
  stage.addEventListener("pointerup", (e) => {
    if (!drag || !e.isPrimary) return;
    if (!drag.real && drag.does === "new") { box = around(drag.start); draw(); }
    drag = null;
  });
  stage.addEventListener("pointercancel", () => { drag = null; });
  $("faceMode").onchange = $("faceWhat").onchange = $("faceWho").onchange = pick;
  $("big").addEventListener("load", draw);
  addEventListener("resize", draw);
  $("faceCancel").onclick = close;
  $("faceFixGo").onclick = async () => {
    $("faceFixGo").disabled = true;
    const text = await use.start(shot, options());
    if (text) { $("faceText").textContent = text; $("faceFixGo").disabled = false; }
  };
}
