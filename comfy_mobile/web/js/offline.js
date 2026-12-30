// 手机里存的图：预览图自动存最近的，收藏的存无损原图
import { imageUrl, thumbUrl, version } from "./api.js";

export const supported = isSecureContext && "serviceWorker" in navigator && "caches" in window;
const FLAG = "offline";
const key = (s) => `/m/offline/${encodeURIComponent(s.name)}?v=${version(s)}`;

export function enabled() {
  try { return supported && localStorage.getItem(FLAG) === "1"; } catch { return false; }
}

export async function enable() {
  await navigator.serviceWorker.register("/m/sw.js", { scope: "/m/" });
  await navigator.serviceWorker.ready;
  localStorage.setItem(FLAG, "1");
  navigator.storage?.persist?.().catch(() => {});   // 请手机别自动清掉
}

export async function disable() {
  localStorage.removeItem(FLAG);
  for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  for (const n of ["shell", "thumbs", "previews", "full"]) await caches.delete(n);
}

// 去掉 PNG 里的文字信息（提示词、参数），像素数据原样不动
export function stripPng(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  if (view.getUint32(0) !== 0x89504e47) return new Blob([bytes], { type: "image/png" });
  const keep = [bytes.subarray(0, 8)];
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (!["tEXt", "zTXt", "iTXt", "eXIf", "tIME"].includes(type)) keep.push(bytes.subarray(at, end));
    at = end;
  }
  return new Blob(keep, { type: "image/png" });
}

let turn = 0;
// 让手机里的预览图跟这份名单一致：缺的补上，多的删掉
export async function sync(shots) {
  if (!enabled()) return;
  const mine = ++turn;
  const want = new Map(shots.map((s) => [new URL(key(s), location.origin).href, s]));
  // 小图先存完，再慢慢存预览图
  for (const [name, link] of [["thumbs", thumbUrl], ["previews", (s) => imageUrl(s, true)]]) {
    const cache = await caches.open(name);
    const have = new Set((await cache.keys()).map((r) => r.url));
    for (const url of have) if (!want.has(url)) await cache.delete(url);
    for (const [url, s] of want) {
      if (mine !== turn || !enabled()) return;
      if (have.has(url)) continue;
      const r = await fetch(link(s));
      if (r.ok && enabled()) await cache.put(url, r);
      else if (r.status === 404 && name === "thumbs") break;   // 电脑上还是旧版，没有小图
    }
  }
}

export async function keep(shot) {
  const r = await fetch(imageUrl(shot));
  // 电脑没开时拿到的是压缩版，不能当原图收藏
  if (!r.ok || r.headers.get("X-Offline")) throw new Error("no original");
  const blob = stripPng(await r.arrayBuffer());
  await (await caches.open("full")).put(key(shot), new Response(blob, { headers: { "Content-Type": "image/png" } }));
  const previews = await caches.open("previews");
  if (!(await previews.match(key(shot)))) {
    const small = await fetch(imageUrl(shot, true));
    if (small.ok) await previews.put(key(shot), small);
  }
}

export const unkeep = async (shot) => (await caches.open("full")).delete(key(shot));

export async function forget(shots) {
  if (!supported) return;
  for (const s of shots) for (const n of ["full", "previews", "thumbs"]) if (await caches.has(n)) await (await caches.open(n)).delete(key(s));
}

export async function usage() {
  let bytes = 0, count = 0;
  for (const n of ["thumbs", "previews", "full"]) {
    const c = await caches.open(n);
    for (const r of await c.keys()) {
      bytes += (await (await c.match(r)).blob()).size;
      if (n === "previews") count++;
    }
  }
  return { count, mb: bytes / 1e6 };
}
