// 出图后的通知。内容固定是“作图完成”，写在 sw.js 里
import * as offline from "./offline.js";

const FLAG = "push";
export const supported = offline.supported && "PushManager" in window && "Notification" in window;
export function enabled() {
  try { return supported && offline.enabled() && Notification.permission === "granted" && localStorage.getItem(FLAG) === "1"; } catch { return false; }
}

const post = (path, body = {}) =>
  fetch(`/m/api/push/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// 开成了返回空字符串，没成返回原因
export async function enable() {
  // 这一句要放最前面，手机只认刚点完那一下
  if (await Notification.requestPermission() !== "granted") return "手机没允许。去 设置 → 通知 → 出图 里打开";
  const r = await fetch("/m/api/push/key", { cache: "no-store" });
  if (!r.ok) return "电脑上的 ComfyUI 要重启一次";
  const { key } = await r.json();
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe();
  const { endpoint } = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  const sent = await post("on", { endpoint });
  const status = sent.ok ? (await sent.json()).status : 400;
  if (status < 200 || status >= 300) return status ? `苹果没收，代码 ${status}` : "电脑连不上苹果的服务器，看看电脑有没有网";
  localStorage.setItem(FLAG, "1");
  return "";
}

export async function disable() {
  localStorage.removeItem(FLAG);
  if (!supported) return;
  const reg = await navigator.serviceWorker.getRegistration("/m/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await post("off", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

// 正看着页面就告诉电脑不用发
export function looking() {
  if (enabled() && !document.hidden) post("looking").catch(() => {});
}
