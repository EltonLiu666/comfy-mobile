// 版本和更新：页面开着时每小时悄悄查一次，有新版就弹出公告，并在“设置”上点个小圆点。要不要装由用户决定
const $ = (id) => document.getElementById(id);
const MINUTE = 60 * 1000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
let use = {};       // 外面给的 busy()、restart(做完之后)、reload()
let next = "";      // 按钮现在做什么："" 检查，"install" 安装，"restart" 重启
let latest = "";    // 查到的最新版本号
let tried = 0;      // 上次自己去查是什么时候。没查成的话隔一会儿再试，不连着试

const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 存不了就下次再说 */ } };
const ago = (k) => Date.now() - (Number(read(k)) || 0);
const say = (text) => { $("updateText").textContent = $("noticeText").textContent = text; };

async function ask(path) {
  const r = await fetch(`/m/api/update/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  if (r.status === 404 || r.status === 405) return { state: "old" };
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function become(what) {
  next = what;
  $("updateGo").textContent = { "": "检查更新", install: "立即更新", restart: "重启并完成更新" }[what];
  $("noticeGo").textContent = what === "restart" ? "重启并完成更新" : "立即更新";
  $("noticeLater").textContent = what === "restart" ? "稍后重启" : "暂不更新";
  $("noticeMute").hidden = what === "restart";
  $("updateGo").classList.toggle("fill", Boolean(what));
  $("settingsOpen").classList.toggle("dot", Boolean(what));
}

// 新版本的更新内容，跳过几个版本就都列出来
function list(news, title) {
  return news.flatMap((v) => {
    const notes = document.createElement("ul");
    notes.append(...v.notes.map((n) => Object.assign(document.createElement("li"), { textContent: n })));
    return [Object.assign(document.createElement("h3"), { textContent: title(v) }), notes];
  });
}

const news = (all) => $("updateNews").replaceChildren(...list(all, (v) => `${v.version}${v.date ? `（${v.date}）` : ""}`));

// 打开页面时弹的公告。正锁着、或者开着别的窗口就等一等，不抢
let waiting = 0;
function announce(r) {
  latest = r.latest;
  // 点过“暂不更新”的，这个版本一天内不再弹；又出了更新的版本还是要弹
  const later = read("updateLater");
  if (read("updateMute") || (later?.version === r.latest && Date.now() - later.time < DAY)) return;
  clearInterval(waiting);
  const pop = () => {
    if (document.querySelector("dialog[open]") || document.documentElement.classList.contains("locked")) return;
    clearInterval(waiting);
    if (next !== "install") return;   // 等的时候已经在设置里装好了
    $("noticeNews").replaceChildren(...list(r.news, (v) => `v${v.version} 更新：`));
    $("noticeText").textContent = "";
    $("noticeNever").checked = false;
    $("updateBox").showModal();
    $("updateBox").focus();
  };
  waiting = setInterval(pop, 1000);
  pop();
}

const WRONG = {
  dev: "开发版，不接收在线更新",
  old: "需要先重启一次 ComfyUI，才能使用在线更新",
  offline: "暂时无法连接 GitHub，请检查电脑的网络后重试",
  locked: "文件正被其他程序占用，已恢复到更新前的版本。请稍后重试",
  bad: "更新包不完整，未做任何改动。请稍后重试",
};

function show(r, quiet) {
  if (r.version) $("version").textContent = `版本 ${r.version}`;
  $("updateGo").hidden = Boolean(r.version?.endsWith("-dev")) && !r.restart;
  if (r.restart) { become("restart"); say("新版本已安装，重启 ComfyUI 后生效"); return; }
  if (r.state === "new") { become("install"); news(r.news); say(`发现新版本 ${r.latest}`); return; }
  become("");
  news([]);
  if (r.state === "latest") say("已是最新版本");
  else if (!quiet) say(WRONG[r.state] ?? WRONG.bad);
}

async function check(quiet) {
  if (!quiet) say("正在检查");
  const r = await ask("check");
  if (["new", "latest"].includes(r.state)) {
    write("updateChecked", Date.now());
    write("updateFound", r.state === "new" ? r : null);   // 记下来，下次打开不用再查也知道有新版
  }
  else if (quiet) return;   // 自己查的没查成就当没查过，已经显示的不动
  show(r, quiet);
  if (quiet && r.state === "new") announce(r);
}

async function install() {
  say("正在下载并安装，请不要关闭电脑上的 ComfyUI");
  const r = await ask("install");
  if (r.state !== "ok") return r.state in WRONG ? say(WRONG[r.state]) : show(r);   // 没装成就留着按钮，可以再点
  $("version").textContent = `版本 ${r.version}`;
  news([]);
  if (r.restart) { become("restart"); say("新版本已安装，重启 ComfyUI 后生效"); return; }
  become("");
  say("更新完成，正在刷新页面");
  use.reload();
}

// 连上电脑之后叫一次
export async function connected() {
  try {
    const r = await fetch("/m/api/version", { cache: "no-store" });
    if (!r.ok) return say(WRONG.old);
    const now = await r.json(), found = read("updateFound");
    show({ ...now, state: "" }, true);
    if ($("updateGo").hidden) return say(WRONG.dev);
    if (next) return;
    if (found?.version === now.version) { show(found, true); announce(found); }
    await look();
  } catch { /* 没查成，下次再说 */ }
}

// 到时间了就查一次。开发版、等着重启、正在安装、页面没在看的时候都不查
async function look() {
  if (document.hidden || $("updateGo").hidden || $("updateGo").disabled || next === "restart") return;
  if (ago("updateChecked") < HOUR || Date.now() - tried < 10 * MINUTE) return;
  tried = Date.now();
  await check(true).catch(() => {});
}

export function start(actions) {
  use = actions;
  // 页面一直开着，或者切走又切回来，也要能发现新版
  setInterval(look, 10 * MINUTE);
  document.addEventListener("visibilitychange", look);
  const act = async () => {
    const buttons = [$("updateGo"), $("noticeGo"), $("noticeLater")];
    for (const b of buttons) b.disabled = true;
    try {
      if (next === "restart") await use.restart(say);
      else if (next === "install") await install();
      else await check();
    } catch { say("电脑没有回应，请稍后重试"); }
    for (const b of buttons) b.disabled = false;
  };
  $("updateGo").onclick = $("noticeGo").onclick = act;
  // 不更新：勾了就以后都不弹，没勾明天再提醒。设置里的检查更新和小圆点照旧
  $("noticeLater").onclick = () => {
    if (next === "install") {
      if ($("noticeNever").checked) write("updateMute", true);
      else write("updateLater", { version: latest, time: Date.now() });
    }
    $("updateAsk").checked = !read("updateMute");
    $("updateBox").close();
  };
  $("updateBox").addEventListener("cancel", (e) => { e.preventDefault(); if (!$("noticeLater").disabled) $("noticeLater").click(); });
  $("updateAsk").checked = !read("updateMute");
  $("updateAsk").onchange = () => { write("updateMute", !$("updateAsk").checked); write("updateLater", 0); };
}
