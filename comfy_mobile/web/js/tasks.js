// 任务列表：看电脑上排着哪些任务，挑着取消。自己的和别处提交的分开放
import { shortId } from "./api.js";

const $ = (id) => document.getElementById(id);
const make = (tag, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };

let use = {};       // 外面给的 queue()、mine()、progress()、cancelMine(ids)、cancelOther(id)
let sure = "";      // 点过一次“取消”、等着确认的那个别处任务
let timer = 0;
const FEW = 3;      // 别的设备任务不超过这么多就直接列出来，多了收成一条
const opened = new Set();   // 点开了的设备
let turn = 0;       // 连着刷新几次时，只认最后一次的结果

const clock = (ms) => new Date(ms).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

const from = (client) => (client.startsWith("mobile-") ? "其他手机或浏览器" : "电脑上的 ComfyUI");

// 电脑上的 ComfyUI 提交的没有名字，就写从哪来的。都写上几点提交的
const origin = ({ client, title, time }) => [title || from(client), time ? `${clock(time)} 提交` : ""];

const waiting = (place) => (place ? `前面还有 ${place} 个` : "正在运行");

function row(task, place, mine) {
  const [title, detail] = mine ? [task.title || "出图", task.detail] : origin(task);
  const state = make("small", { className: "state" });
  state.textContent = !place && mine ? working() : waiting(place);
  const number = make("small", { className: "number", textContent: shortId(task.id) });
  if (!place && mine) state.id = "taskNow";
  const asking = sure === task.id;
  const off = make("button", { type: "button", textContent: asking ? "确定取消？" : "取消", className: asking ? "danger" : "" });
  off.setAttribute("aria-label", `${off.textContent} ${title}`);
  off.onclick = () => (mine ? stop(off, () => use.cancelMine([task.id])) : asking ? stop(off, () => use.cancelOther(task.id)) : ask(task.id));
  return make("li", {}, make("div", {}, make("b", {}, title, number), make("small", { textContent: detail ?? "", hidden: !detail }), state), off);
}

const working = () => { const part = use.progress(); return part ? `正在画，${Math.round(part * 100)}%` : "准备中"; };

// 同一台设备的任务。list 里每一项是 [任务, 前面还有几个]
function group(client, list) {
  const rows = list.map(([task, place]) => row(task, place, false));
  if (rows.length <= FEW) return rows;
  const box = make("details", { open: opened.has(client) },
    make("summary", {}, make("b", { textContent: `${from(client)}，${rows.length} 个任务` }), make("small", { textContent: waiting(list[0][1]) })),
    make("ol", {}, ...rows));
  box.ontoggle = () => opened[box.open ? "add" : "delete"](client);
  return [make("li", { className: "group" }, box)];
}

// 别处的任务可能是电脑上跑了很久的，要点两次才取消
function ask(id) {
  sure = id;
  clearTimeout(timer);
  timer = setTimeout(() => { sure = ""; draw(); }, 4000);
  draw();
}

async function stop(button, work) {
  sure = "";
  button.disabled = true;
  $("tasksText").textContent = "";
  try { await work(); } catch { $("tasksText").textContent = "没取消成，电脑没有回应。再点一次试试。"; }
  draw();
}

export async function draw() {
  if (!$("tasks").open) return;
  const now = ++turn;
  let all;
  try { all = await use.queue(); } catch { $("tasksText").textContent = "连不上电脑，看不到任务。"; return; }
  if (now !== turn) return;
  const ids = use.mine();
  const mine = [], others = new Map();   // others：每台设备一份
  all.forEach((task, place) => {
    if (ids.includes(task.id)) mine.push(row(task, place, true));
    else others.set(task.client, [...others.get(task.client) ?? [], [task, place]]);
  });
  $("tasksMine").replaceChildren(...mine);
  $("tasksOther").replaceChildren(...[...others].flatMap(([client, list]) => group(client, list)));
  $("tasksMineBox").hidden = !mine.length;
  $("tasksOtherBox").hidden = !others.size;
  $("tasksStop").hidden = mine.length < 2;
  $("tasksNone").hidden = all.length > 0;
}

// 只换进度的数字，不用重新问电脑
export function progress() { if ($("taskNow")) $("taskNow").textContent = working(); }

export function start(actions) {
  use = actions;
  $("tasksOpen").onclick = () => {
    sure = "";
    $("tasksText").textContent = "";
    $("tasks").showModal();
    $("tasks").focus();
    draw();
  };
  $("tasksClose").onclick = () => $("tasks").close();
  $("tasksStop").onclick = () => stop($("tasksStop"), () => use.cancelMine(use.mine())).then(() => { $("tasksStop").disabled = false; });
}
