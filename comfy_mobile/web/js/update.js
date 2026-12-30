// 版本和更新：每天悄悄查一次，有新版就在“设置”上点个小圆点。要不要装由用户决定
const $ = (id) => document.getElementById(id);
const DAY = 24 * 3600 * 1000;
let use = {};       // 外面给的 busy()、restart(做完之后)、reload()
let next = "";      // 按钮现在做什么："" 检查，"install" 安装，"restart" 重启

const ago = () => { try { return Date.now() - (Number(localStorage.getItem("updateChecked")) || 0); } catch { return 0; } };
const say = (text) => { $("updateText").textContent = text; };

async function ask(path) {
  const r = await fetch(`/m/api/update/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  if (r.status === 404 || r.status === 405) return { state: "old" };
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function become(what) {
  next = what;
  $("updateGo").textContent = { "": "检查更新", install: "立即更新", restart: "重启并完成更新" }[what];
  $("updateGo").classList.toggle("fill", Boolean(what));
  $("settingsOpen").classList.toggle("dot", Boolean(what));
}

function news(list) {
  $("updateNews").replaceChildren(...list.flatMap((v) => {
    const notes = document.createElement("ul");
    notes.append(...v.notes.map((n) => Object.assign(document.createElement("li"), { textContent: n })));
    return [Object.assign(document.createElement("h3"), { textContent: `${v.version}${v.date ? `（${v.date}）` : ""}` }), notes];
  }));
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
  if (["new", "latest"].includes(r.state)) try { localStorage.setItem("updateChecked", String(Date.now())); } catch { /* 存不了就下次再查 */ }
  show(r, quiet);
}

async function install() {
  say("正在下载并安装，请不要关闭电脑上的 ComfyUI");
  const r = await ask("install");
  if (r.state !== "ok") return show(r);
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
    show({ ...(await r.json()), state: "" }, true);
    if ($("updateGo").hidden) return say(WRONG.dev);
    if (!next && ago() > DAY) await check(true);
  } catch { /* 没查成，下次再说 */ }
}

export function start(actions) {
  use = actions;
  $("updateGo").onclick = async () => {
    $("updateGo").disabled = true;
    try {
      if (next === "restart") await use.restart(say);
      else if (next === "install") await install();
      else await check();
    } catch { say("电脑没有回应，请稍后重试"); }
    $("updateGo").disabled = false;
  };
}
