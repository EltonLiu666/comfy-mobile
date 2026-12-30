// 提示词库：自己起标题、写内容，只存在这台手机里
const $ = (id) => document.getElementById(id);
const KEY = "library";

// 第一次打开时放两条样子，删掉就不会再出现
const SAMPLES = [
  { title: "黑色西装", text: "black suit, black suit jacket, white collared shirt, black necktie, black pants, black footwear" },
  { title: "白色西装", text: "white suit, white suit jacket, black collared shirt, white necktie, white pants, white footwear" },
];

function read() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(saved) ? saved : SAMPLES;
  } catch { return SAMPLES; }
}
let list = read();
let editing = null;   // 正在改的那条，新加时是 null
let use = {};         // 外面给的 copy(文字, 按钮) 和 paste(文字, 按钮)

// 存不进去就保持原样，返回 false
function write(next) {
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { return false; }
  list = next;
  draw();
  return true;
}

function make(tag, props, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

function draw() {
  $("entries").replaceChildren(...list.map((item, i) => {
    const button = (name, click) => {
      const b = make("button", { type: "button", textContent: name, onclick: () => click(b) });
      b.setAttribute("aria-label", `${name} ${item.title}`);
      return b;
    };
    return make("li", { className: "entry" },
      make("b", { textContent: `${i + 1}. ${item.title}` }),
      make("p", { textContent: item.text }),
      make("div", { className: "ops" },
        button("修改", () => edit(item)),
        button("复制", (b) => use.copy(item.text, b)),
        button("粘贴", (b) => use.paste(item.text, b))));
  }));
  $("noEntries").hidden = list.length > 0;
}

function say(text) { $("entryTip").textContent = text ?? ""; $("entryTip").hidden = !text; }

function edit(item) {
  editing = item;
  $("editorName").textContent = item ? "修改提示词" : "新的提示词";
  $("entryTitle").value = item?.title ?? "";
  $("entryText").value = item?.text ?? "";
  $("entryRemove").hidden = !item;
  say();
  $("editor").showModal();
  $("editor").focus();
}

function save() {
  const text = $("entryText").value.trim();
  if (!text) return say("内容还空着。");
  // 没写标题就拿第一个词顶上
  const title = $("entryTitle").value.trim() || text.split(/[,，\n]/)[0].trim() || "没有标题";
  const item = { title, text };
  const next = editing ? list.map((x) => (x === editing ? item : x)) : [...list, item];
  if (!write(next)) return say("没存上，手机空间可能不够。");
  $("editor").close();
}

export function start(actions) {
  use = actions;
  $("entryAdd").onclick = () => edit(null);
  $("entryCancel").onclick = () => $("editor").close();
  $("entrySave").onclick = save;
  $("entryRemove").onclick = () => {
    if (!confirm(`要删掉“${editing.title}”吗？`)) return;
    if (write(list.filter((x) => x !== editing))) $("editor").close();
    else say("没删成，再试一次。");
  };
  draw();
}
