// 离线用的后台脚本，只有打开“离线看图”才会装上。
// 页面文件：先问电脑，问不到就用手机里存的
// 小图和预览图：手机里有就直接用
// 原图：收藏过的用手机里的，没收藏的问电脑，电脑没开就拿预览图顶上
const SHELL = "shell", THUMB = "thumbs", PREVIEW = "previews", FULL = "full";
const FILES = ["index.html", "css/style.css", "data/characters.json",
  ...["app", "connection", "api", "characters", "face", "features", "history", "library", "lock", "lock-first", "offline", "polish", "push", "roles", "save", "seed", "tasks", "update", "workflow", "zoom"].map((n) => `js/${n}.js`)].map((f) => `/m/${f}`);

let downUntil = 0;   // 刚发现电脑没开，几秒内不再傻等

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "no-cache" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);

async function shell(request, url) {
  const cache = await caches.open(SHELL);
  const key = url.pathname === "/m/" ? "/m/index.html" : url.pathname;
  const saved = await cache.match(key);
  if (saved && Date.now() < downUntil) return saved;
  try {
    const asking = fetch(url.pathname, { cache: "no-cache" });
    const r = await (saved ? within(asking, 2500) : asking);
    if (r.ok && !r.redirected) await cache.put(key, r.clone());
    return r.ok || !saved ? r : saved;
  } catch (e) {
    downUntil = Date.now() + 5000;
    if (saved) return saved;
    throw e;
  }
}

const keyOf = (url) => `/m/offline/${encodeURIComponent(url.searchParams.get("filename") ?? url.searchParams.get("name"))}?v=${url.searchParams.get("v")}`;

async function stored(kind, request, url) {
  const cache = await caches.open(kind);
  const saved = await cache.match(keyOf(url));
  if (saved) return saved;
  const r = await fetch(request);
  if (r.ok) cache.put(keyOf(url), r.clone()).catch(() => {});
  return r;
}

async function full(request, url) {
  const mine = await (await caches.open(FULL)).match(keyOf(url));
  if (mine) return mine;
  const small = await (await caches.open(PREVIEW)).match(keyOf(url));
  const stand = async () => new Response(await small.blob(), { headers: { "Content-Type": "image/webp", "X-Offline": "preview" } });
  if (small && url.searchParams.has("offline")) return stand();
  try {
    return await (small ? within(fetch(request), 8000) : fetch(request));
  } catch (e) {
    if (small) return stand();
    throw e;
  }
}

// 通知写什么由电脑定，见 push.py。没带内容的（电脑上还是旧版）就说“作图完成”
self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data?.json() ?? {}; } catch { /* 读不懂就用默认的 */ }
  e.waitUntil(self.registration.showNotification(m.title || "作图完成", { body: m.body || "", tag: m.tag || "done" }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((all) => { const page = all.find((c) => new URL(c.url).pathname.startsWith("/m")); if (!page) return self.clients.openWindow("/m/index.html#shots"); page.postMessage("shots"); return page.focus(); }));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname === "/view" && url.searchParams.has("v")) {
    e.respondWith(url.searchParams.has("preview") ? stored(PREVIEW, e.request, url) : full(e.request, url));
  } else if (url.pathname === "/m/api/thumb") {
    e.respondWith(stored(THUMB, e.request, url));
  } else if (url.pathname.startsWith("/m/") && !url.pathname.startsWith("/m/api/") && url.pathname !== "/m/ca.crt" && url.pathname !== "/m/sw.js") {
    e.respondWith(shell(e.request, url));
  }
});
