// 手机通知：打开、关闭，还有要哪几种。发不发、写什么由电脑上的 push.py 决定
import { device } from "./api.js";
import * as offline from "./offline.js";

const FLAG = "push", WANT = "pushWant";
// mode：each 每张都发，all 全部画完发一次，none 不发。跟 push.py 的 DEFAULT 一样
const DEFAULT = { mode: "each", failed: true, others: false, started: false, names: false };

export const supported = offline.supported && "PushManager" in window && "Notification" in window;
export function enabled() {
  try { return supported && offline.enabled() && Notification.permission === "granted" && localStorage.getItem(FLAG) === "1"; } catch { return false; }
}
export function want() {
  try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(WANT)) }; } catch { return { ...DEFAULT }; }
}

const post = (path, body = {}) =>
  fetch(`/m/api/push/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// 地址、加密用的钥匙和选择一起交给电脑。quiet 是只存，不试发
function register(sub, quiet) {
  const { endpoint, keys } = sub.toJSON();
  return post("on", { endpoint, ...keys, device, want: want(), quiet });
}
const current = async () => (await navigator.serviceWorker.getRegistration("/m/"))?.pushManager.getSubscription();

// 开成了返回空字符串，没成返回原因
export async function enable() {
  // 这一句要放最前面，手机只认刚点完那一下
  if (await Notification.requestPermission() !== "granted") return "手机没允许。去 设置 → 通知 → 出图 里打开";
  const r = await fetch("/m/api/push/key", { cache: "no-store" });
  if (!r.ok) return "电脑上的 ComfyUI 要重启一次";
  const { key } = await r.json();
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe();
  const sent = await register(await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }), false);
  const status = sent.ok ? (await sent.json()).status : 400;
  if (status < 200 || status >= 300) return status ? `苹果没收，代码 ${status}` : "电脑连不上苹果的服务器，看看电脑有没有网";
  localStorage.setItem(FLAG, "1");
  return "";
}

export async function disable() {
  localStorage.removeItem(FLAG);
  if (!supported) return;
  const sub = await current();
  if (!sub) return;
  await post("off", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

// 改了选择，马上告诉电脑。没送到也留着，下次连上电脑时 checkIn 会再送
export async function choose(change) {
  localStorage.setItem(WANT, JSON.stringify({ ...want(), ...change }));
  const sub = await current();
  if (!sub || !(await register(sub, true)).ok) throw new Error("not sent");
}

// 每次连上电脑都报到一次：以前打开的只存了地址，借这个机会补上钥匙和选择
export async function checkIn() {
  if (!enabled()) return;
  const sub = await current();
  if (sub) await register(sub, true);
  else localStorage.removeItem(FLAG);   // 手机自己把它关了，开关也要跟着关
  looking();
}

// 正看着页面就告诉电脑不用发，已经弹出来的也收掉
export function looking() {
  if (!enabled() || document.hidden) return;
  post("looking", { device }).catch(() => {});
  navigator.serviceWorker.getRegistration("/m/").then((reg) => reg?.getNotifications()).then((all) => all?.forEach((n) => n.close())).catch(() => {});
}
