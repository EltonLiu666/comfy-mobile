// 最近使用：每次出图时记下当时的提示词和角色，只留最近 20 条，只存在这台手机里
const $ = (id) => document.getElementById(id);
const make = (tag, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
const KEY = "history", MOST = 20;
// 只记提示词和角色。画幅、张数、步数这些不算，导入时也不动
const KEEP = ["scene", "negative", "source", "known", "lora", "outfit", "character", "strength", "others", "order", "apart"];

function read() {
  try { const saved = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(saved) ? saved : []; } catch { return []; }
}
let list = read();
let use = {};   // 外面给的 names(参数)、load(参数)、copy(文字, 按钮)

function write(next) {
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { return; }   // 存不下就不记，不能耽误出图
  list = next;
  draw();
}

// 词和角色都一样就算同一条，只差强度的也算
const same = (x) => JSON.stringify([x.scene, x.negative, x.source, x.known?.tag, x.lora, x.outfit, x.character, x.others?.map((r) => [r.lora, r.outfit, r.character]), x.order, x.apart]);

export function record(p) {
  const item = { time: Date.now() };
  for (const k of KEEP) item[k] = p[k];
  const copy = JSON.parse(JSON.stringify(item));   // 抄一份，页面上再改也不影响
  write([copy, ...list.filter((x) => same(x) !== same(copy))].slice(0, MOST));
}

const when = (time) => new Date(time).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

const titleOf = (item) => use.names(item).join("、") || "没有角色";

// 列表里一条只占两行，点开在单独的窗口里看全部
function row(item) {
  const b = make("button", { type: "button", onclick: () => open(item) },
    make("b", { textContent: titleOf(item) }), make("small", { textContent: when(item.time) }), make("span", { textContent: item.scene || "画面是空的" }));
  return make("li", {}, b);
}

let opened = null;   // 窗口里正在看的那条

function open(item) {
  opened = item;
  const names = use.names(item), words = [item.character, ...item.others.map((r) => r.character)];
  const parts = [["画面", item.scene], ["不想出现的内容", item.negative],
    ...words.map((text, i) => [names[i] ? `${names[i]} 的角色词` : "角色词", text])];
  $("pastName").textContent = titleOf(item);
  $("pastTime").textContent = `${when(item.time)} 出图`;
  $("pastParts").replaceChildren(...parts.filter(([, text]) => text).map(([name, text]) => {
    const copy = make("button", { type: "button", textContent: "复制", ariaLabel: `复制${name}` });
    copy.onclick = () => use.copy(text, copy);
    return make("div", { className: "field" }, make("div", { className: "head" }, make("span", { className: "name", textContent: name }), copy), make("p", { textContent: text }));
  }));
  $("pastItem").showModal();
  $("pastItem").focus();
}

export function draw() {
  $("past").replaceChildren(...list.map(row));
  $("noPast").hidden = list.length > 0;
  $("pastClear").hidden = !list.length;
}

export function start(actions) {
  use = actions;
  $("pastClose").onclick = () => $("pastItem").close();
  $("pastUse").onclick = () => { $("pastItem").close(); use.load(opened); };
  $("pastRemove").onclick = () => { write(list.filter((x) => x !== opened)); $("pastItem").close(); };
  $("pastClear").onclick = () => { if (confirm("要清空全部记录吗？提示词库里存的不受影响。")) write([]); };
  $("libTab").onchange = (e) => {
    $("libMine").hidden = e.target.value !== "mine";
    $("libPast").hidden = e.target.value !== "past";
  };
}
