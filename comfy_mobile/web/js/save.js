// 把图片存到手机。三种情况：
// 1. https 打开：用系统的分享菜单，可以直接“存储图像”进相册
// 2. iPhone 用 http 打开：Safari 不给用分享菜单，多张就打成一个压缩包
// 3. 其他手机和电脑：一张一张下载

export const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const canShare = isSecureContext && Boolean(navigator.canShare?.({ files: [new File(["x"], "x.png", { type: "image/png" })] }));

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let ready = { key: "", files: [] };

function click(href, download) {
  const a = Object.assign(document.createElement("a"), { href, download });
  document.body.append(a);
  a.click();
  a.remove();
}

// 分享菜单一次吃不下太多，分批来；存到第几张记在这里
let batch = 20;
let progress = { key: "", done: 0 };

async function share(shots, urlOf, say, stopped) {
  const all = shots.map(urlOf).join();
  if (progress.key !== all) progress = { key: all, done: 0 };
  const part = shots.slice(progress.done, progress.done + batch);
  const key = part.map(urlOf).join();
  let retry = true;
  if (ready.key !== key) {
    retry = false;
    const files = [];
    for (const [i, s] of part.entries()) {
      if (stopped()) return "";
      say(`正在准备 ${i + 1} / ${part.length}`);
      const r = await fetch(urlOf(s));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      // 电脑没开又没收藏的，手机里只有压缩版
      const small = r.headers.get("X-Offline") === "preview";
      files.push(small ? new File([await r.blob()], s.name.replace(/png$/i, "webp"), { type: "image/webp" }) : new File([await r.blob()], s.name, { type: "image/png" }));
    }
    ready = { key, files };
  }
  const small = ready.files.filter((f) => f.type === "image/webp").length;
  try {
    await navigator.share({ files: ready.files });
  } catch (e) {
    if (e.name === "AbortError") return "没有保存";
    if (e.name !== "NotAllowedError") throw e;
    // 第一次多半是准备太久，菜单弹不出来；再点还不行就是太多了，减半
    if (retry && batch > 1 && part.length > 1) { batch = Math.ceil(part.length / 2); ready = { key: "", files: [] }; return "一次太多，再点一次少存几张"; }
    return "准备好了，再点一次保存";
  }
  ready = { key: "", files: [] };
  progress.done += part.length;
  const left = shots.length - progress.done;
  if (!left) progress = { key: "", done: 0 };
  return left ? `存了 ${progress.done} 张，再点存剩下 ${left} 张` : small ? `已交给系统保存，其中 ${small} 张是压缩版` : "已交给系统保存";
}

// say 用来显示进度；返回最后要显示的一句话
export async function save(shots, urlOf, say, stopped = () => false) {
  if (canShare) return share(shots, urlOf, say, stopped);
  const names = shots.map((s) => s.name);
  if (isApple && names.length > 1) {
    const url = `/m/api/zip?names=${encodeURIComponent(names.join(","))}`;
    say("正在打包");
    if (!(await fetch(url, { method: "HEAD" })).ok) return "重启一次 ComfyUI 才能打包保存";
    click(url, `comfy_${names.length}.zip`);
    return "下载好后去“文件”里点开";
  }
  for (const [i, s] of shots.entries()) {
    if (stopped()) return "";
    say(`正在保存 ${i + 1} / ${names.length}`);
    click(urlOf(s), s.name);
    if (names.length > 1) await wait(800);
  }
  return names.length > 1 ? `已交给浏览器下载 ${names.length} 张` : "";
}
