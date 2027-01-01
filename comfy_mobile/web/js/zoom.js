// 大图缩放：手机双指，电脑滚轮。只动图片，按钮和修复面板不动。看图和修复都用它
const $ = (id) => document.getElementById(id);
const MOST = 8;
let z = { s: 1, x: 0, y: 0 };   // 放大几倍，左上角挪到哪里（屏幕像素）
let pinch = null;    // 双指正在缩放：上一刻两指的距离和中点
let grabbed = null;  // 放大以后拖着看：上一刻手指或鼠标的位置
let use = {};        // 外面给的 changed()（位置变了）、taken()（变成双指了，别的手势让开）

export const scale = () => z.s;

const middle = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2, far: Math.max(Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), 1) });

// 没缩放时图片占的格子，还有里面真正有画面的部分，四周可能有留白
function area() {
  const img = $("big"), w = img.offsetWidth, h = img.offsetHeight, W = img.naturalWidth || 1, H = img.naturalHeight || 1;
  const k = Math.min(w / W, h / H);
  return { w, h, left: (w - W * k) / 2, top: (h - H * k) / 2, wide: W * k, high: H * k };
}

// 一个方向上能挪多远：图比格子大就不露出边，比格子小就居中
const keep = (at, room, before, size, s) => (size * s <= room ? (room - size * s) / 2 - before * s
  : Math.min(Math.max(at, room - (before + size) * s), -before * s));

function put(s, x, y) {
  const a = area();
  s = Math.min(Math.max(s, 1), MOST);
  if (s < 1.02) z = { s: 1, x: 0, y: 0 };
  else z = { s, x: keep(x, a.w, a.left, a.wide, s), y: keep(y, a.h, a.top, a.high, s) };
  $("big").style.transform = z.s === 1 ? "" : `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
  $("zoomBack").hidden = z.s === 1;
  $("zoomBack").textContent = `${z.s.toFixed(1)} 倍 · 还原`;
  use.changed?.();
}

// 以屏幕上的一点为中心放大 by 倍，同时挪动 dx、dy
function around(px, py, by, dx = 0, dy = 0) {
  const r = $("big").getBoundingClientRect(), left = r.left - z.x, top = r.top - z.y;   // 没缩放时格子的左上角
  const s = Math.min(Math.max(z.s * by, 1), MOST), k = s / z.s;
  put(s, (px - left) - ((px - left) - z.x) * k + dx, (py - top) - ((py - top) - z.y) * k + dy);
}

export function reset() { pinch = grabbed = null; put(1, 0, 0); }

export function start(actions) {
  use = actions;
  const viewer = $("viewer"), stage = $("faceStage"), big = $("big");
  const onPicture = (e) => e.target === big || stage.contains(e.target);

  viewer.addEventListener("touchstart", (e) => {
    if (!onPicture(e)) return;
    const t = e.touches;
    grabbed = null;
    if (t.length === 2) { pinch = middle(t); use.taken(); }
    else if (t.length === 1 && z.s > 1 && e.target === big) grabbed = { x: t[0].clientX, y: t[0].clientY };   // 修复时一根手指是画框
  }, { passive: true });
  viewer.addEventListener("touchmove", (e) => {
    const t = e.touches;
    if (pinch && t.length >= 2) {
      const now = middle(t);
      around(pinch.x, pinch.y, now.far / pinch.far, now.x - pinch.x, now.y - pinch.y);
      pinch = now;
    } else if (grabbed) {
      put(z.s, z.x + t[0].clientX - grabbed.x, z.y + t[0].clientY - grabbed.y);
      grabbed = { x: t[0].clientX, y: t[0].clientY };
    } else return;
    e.preventDefault();
  }, { passive: false });
  for (const kind of ["touchend", "touchcancel"]) viewer.addEventListener(kind, (e) => { if (e.touches.length < 2) pinch = null; grabbed = null; });

  // 电脑：滚轮以鼠标为中心缩放，放大后按住拖动。修复时左键是画框，用滚轮键拖
  viewer.addEventListener("wheel", (e) => {
    if (!onPicture(e)) return;
    e.preventDefault();
    const step = e.deltaMode ? e.deltaY * 30 : e.deltaY;   // 有的鼠标按行算
    around(e.clientX, e.clientY, Math.exp(-Math.min(Math.max(step, -120), 120) * (e.ctrlKey ? 0.01 : 0.002)));
  }, { passive: false });
  viewer.addEventListener("mousedown", (e) => {
    if (z.s === 1 || !onPicture(e) || !(e.button === 1 || (e.button === 0 && e.target === big))) return;
    e.preventDefault();   // 免得把图片拖走
    let last = e;
    const move = (m) => { put(z.s, z.x + m.clientX - last.clientX, z.y + m.clientY - last.clientY); last = m; };
    addEventListener("mousemove", move);
    addEventListener("mouseup", () => removeEventListener("mousemove", move), { once: true });
  });

  $("zoomBack").onclick = reset;
  big.addEventListener("load", reset);         // 换了一张
  viewer.addEventListener("close", reset);
  // 面板收起、转屏以后格子变了，重新对一下，别露出边
  new ResizeObserver(() => { if (z.s > 1) put(z.s, z.x, z.y); else use.changed?.(); }).observe(big);
}
