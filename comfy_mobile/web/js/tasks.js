// 任务列表：看电脑上排着哪些任务，挑着取消。自己的和别处提交的分开放
const $ = (id) => document.getElementById(id);
const make = (tag, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };

let use = {};       // 外面给的 queue()、mine()、progress()、cancelMine(ids)、cancelOther(id)
let sure = "";      // 点过一次“取消”、等着确认的那个别处任务
let timer = 0;
let turn = 0;       // 连着刷新几次时，只认最后一次的结果

const clock = (ms) => new Date(ms).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

// 别处的任务没有名字，就写从哪来的、几点提交的
function origin({ client, time }) {
  const from = client.startsWith("mobile-") ? "其他手机或浏览器" : "电脑上的 ComfyUI";
  return [from, time ? `${clock(time)} 提交` : ""];
}

function row(task, place, mine) {
  const [title, detail] = mine ? [task.title || "出图", task.detail] : origin(task);
  const state = make("small", { className: "state" });
  state.textContent = place ? `前面还有 ${place} 个` : mine ? working() : "正在运行";
  if (!place && mine) state.id = "taskNow";
  const asking = sure === task.id;
  const off = make("button", { type: "button", textContent: asking ? "确定取消？" : "取消", className: asking ? "danger" : "" });
  off.setAttribute("aria-label", `${off.textContent} ${title}`);
  off.onclick = () => (mine ? stop(off, () => use.cancelMine([task.id])) : asking ? stop(off, () => use.cancelOther(task.id)) : ask(task.id));
  return make("li", {}, make("div", {}, make("b", { textContent: title }), make("small", { textContent: detail ?? "", hidden: !detail }), state), off);
}

const working = () => { const part = use.progress(); return part ? `正在画，${Math.round(part * 100)}%` : "准备中"; };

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
  const rows = { true: [], false: [] };
  all.forEach((task, place) => rows[ids.includes(task.id)].push(row(task, place, ids.includes(task.id))));
  $("tasksMine").replaceChildren(...rows.true);
  $("tasksOther").replaceChildren(...rows.false);
  $("tasksMineBox").hidden = !rows.true.length;
  $("tasksOtherBox").hidden = !rows.false.length;
  $("tasksStop").hidden = rows.true.length < 2;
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
