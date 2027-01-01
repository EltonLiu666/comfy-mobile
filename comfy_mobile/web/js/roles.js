// 角色 2 起的卡片，和左右站位的拖动。角色 1 还是页面上原来那一栏
import { escapeTag, finder } from "./characters.js";
import { on } from "./features.js";
import { ENOUGH, MOST, noteTitle, parseNote, people, uncounted } from "./workflow.js";

const $ = (id) => document.getElementById(id);
const make = (tag, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };

// 人越多，叠的 LoRA 越多，强度要跟着降，不然画面会崩
const CAP = [0.7, 0.6, 0.5];

let use = {};      // 外面给的 params()、notes()、loras()、recent()、usedCharacter()、changed()、typed()
const before = new WeakMap();   // 每个角色切换来源之前填的内容，切回来时还给它
let drag = null;   // 正在拖哪个角色

const setsOf = (name) => (use.notes()[name] !== undefined ? parseNote(use.notes()[name]).sets : []);

// 下拉框里显示什么：txt 里写了“名称：”就用它，没写就用文件名。两个 LoRA 写了同一个名称时，后面带上文件名
export function label(file, list) {
  const notes = use.notes(), plain = file.replace(/\.safetensors$/i, ""), title = noteTitle(notes[file]);
  if (!title) return plain;
  return list.some((x) => x !== file && noteTitle(notes[x]) === title) ? `${title}（${plain}）` : title;
}

// LoRA 的简称：txt 里的名称优先，没有就取文件名里第一段像名字的，比如 AB-Name-Skin… 就是 Name
export function shortName(file) {
  const title = noteTitle(use.notes()[file]);
  if (title) return title;
  const name = (file ?? "").split(/[\\/]/).pop().replace(/\.safetensors$/i, "");
  return name.split(/[-_\s(（.]+/).find((w) => w.length > 2 && !/^\d+$/.test(w)) ?? name;
}

// 每个角色叫什么：有 LoRA 用简称，内置角色用名字，都没有就用编号。重名的加上编号
export function names(p) {
  const all = people(p).map((r, i) => ((i ? r : p).source === "known" ? (i ? r : p).known?.zh : shortName(r.lora)) || `角色 ${i + 1}`);
  return all.map((n, i) => (all.some((x, k) => k !== i && x.toLowerCase() === n.toLowerCase()) ? `${n} ${i + 1}` : n));
}

// 换 LoRA 或服装，按 txt 重新填
function refill(role, i, lora, outfit) {
  const sets = setsOf(lora), all = use.notes();
  const set = sets.find((x) => x.name === outfit) ?? sets[0] ?? (all[lora] !== undefined ? parseNote(all[lora]) : null);
  const typed = role.edited && !role.lora && !lora;
  role.lora = lora;
  role.outfit = set?.name ?? "";
  if (!typed) role.character = lora ? set?.words ?? "" : "";
  role.strength = Math.min(set?.strength ?? 0.65, CAP[Math.min(i, CAP.length - 1)]);
  role.edited = false;
}

// txt 里“不要”的词
export const avoid = (p) => p.others.map((r) => r.lora && setsOf(r.lora).find((x) => x.name === r.outfit)?.avoid);

// 电脑上的 LoRA 或 txt 变了：没了的去掉，没手动改过的重新填。返回不见了的 LoRA
export function check(p) {
  const lost = [];
  p.others.forEach((r, i) => {
    if (r.lora && !use.loras().includes(r.lora)) { lost.push(r.lora); r.lora = r.outfit = ""; r.edited = true; }
    else if (r.lora && !r.edited) refill(r, i, r.lora, r.outfit);
  });
  return lost;
}

// 在 LoRA 和内置角色之间切换。两边填的内容各留一份
function from(role, source) {
  const kept = before.get(role) ?? {}, { known, lora, outfit, character, strength, edited } = role;
  before.set(role, { ...kept, [role.source]: { known, lora, outfit, character, strength, edited } });
  Object.assign(role, { known: null, lora: "", outfit: "", character: "", strength: 0.65, edited: false }, kept[source], { source });
}

// 关掉“内置角色”功能时，都换回 LoRA
export function onlyLora() {
  for (const role of use.params().others) if (role.source === "known") from(role, "lora");
}

function add() {
  const p = use.params();
  if (p.others.length >= MOST - 1) return;
  p.others.push({ source: "lora", known: null, lora: "", outfit: "", character: "", strength: 0.65, edited: false });
  p.order.push(p.others.length);
  use.changed();
  $("roles").lastElementChild.querySelector(".from input:checked, select").focus({ preventScroll: true });
  $("roles").lastElementChild.scrollIntoView({ block: "nearest" });
}

function remove(i) {
  const p = use.params(), who = i + 1;
  p.others.splice(i, 1);
  p.order = p.order.filter((x) => x !== who).map((x) => (x > who ? x - 1 : x));
  use.changed();
}

function card(role, i) {
  const n = i + 2, title = make("span", { className: "name", textContent: `角色 ${n}` });
  const off = make("button", { type: "button", textContent: "删除", ariaLabel: `删除角色 ${n}` });
  off.onclick = () => remove(i);
  const known = role.source === "known";
  // 这个角色从哪来，和角色 1 一样两种都能选，可以一个用 LoRA、一个用内置的
  const source = make("div", { className: "choices from", hidden: !on("known") && !known }, ...[["lora", "LoRA"], ["known", "内置角色"]].map(([value, name]) =>
    make("label", {}, make("input", { type: "radio", name: `source${n}`, value, checked: role.source === value }), name)));
  source.setAttribute("role", "radiogroup");
  source.setAttribute("aria-label", `角色 ${n} 从哪来`);
  source.onchange = (e) => {
    from(role, e.target.value);
    use.changed();
    $("roles").children[i]?.querySelector(".from input:checked").focus({ preventScroll: true });
  };
  const input = make("input", { type: "search", enterKeyHint: "search", autocapitalize: "off", autocomplete: "off", spellcheck: false, placeholder: "输入角色名或作品名", ariaLabel: `给角色 ${n} 搜索内置角色` });
  const found = make("div", { className: "found", hidden: true });
  finder(input, found, { recent: use.recent, pick(c) {
    role.known = c;
    role.character = escapeTag(c.tag);
    role.edited = false;
    use.usedCharacter(c);
    use.changed();
  } });
  const picker = make("div", { hidden: !known }, input, found, make("p", { className: "hint", textContent: role.known ? `已选：${role.known.zh}` : "这些角色底模本来就会画，不用 LoRA。" }));

  const list = use.loras();
  const select = make("select", { ariaLabel: `角色 ${n} 的 LoRA`, hidden: known }, new Option("不用 LoRA", ""), ...list.map((x) => new Option(label(x, list), x)));
  // 电脑还没连上时名单是空的，先把选中的放进去
  if (role.lora && !list.includes(role.lora)) select.append(new Option(label(role.lora, list), role.lora));
  select.value = role.lora;
  select.onchange = () => { refill(role, i, select.value); use.changed(); };

  const sets = setsOf(role.lora);
  const outfits = make("div", { className: "choices outfits", hidden: !sets.length }, ...sets.map(({ name }) =>
    make("label", {}, make("input", { type: "radio", name: `outfit${n}`, value: name, checked: name === role.outfit }), name)));
  outfits.setAttribute("role", "radiogroup");
  outfits.setAttribute("aria-label", `角色 ${n} 的服装`);
  outfits.onchange = (e) => { refill(role, i, role.lora, e.target.value); use.changed(); };

  const out = make("output", { value: Number(role.strength).toFixed(2) });
  const range = make("input", { type: "range", min: 0, max: 1.2, step: 0.05, id: `strength${n}` });
  range.value = role.strength;
  range.oninput = () => { role.strength = Number(range.value); role.edited = true; out.value = role.strength.toFixed(2); use.typed(); };
  const slider = make("div", { className: "slider", hidden: !role.lora }, make("label", { htmlFor: range.id, textContent: "强度" }), range, out);

  const words = make("textarea", { id: `character${n}`, rows: 3, value: role.character, spellcheck: false, autocapitalize: "off", autocomplete: "off", placeholder: role.lora || known ? "触发词、发色、瞳色、衣服" : "1girl 或 1boy，再写外貌和衣服，也可以写底模认识的角色名" });
  words.oninput = () => { role.character = words.value; role.edited = true; use.typed(); };
  return make("div", { className: "role" }, make("div", { className: "head" }, title, off), source, picker, select, outfits, slider,
    make("label", { className: "sub", htmlFor: words.id, textContent: "角色词" }), words);
}

/* ---------- 站位 ---------- */

// 按顺序摆好。正在拖的那个跟着手指走，不归这里管
function place() {
  const p = use.params(), n = p.order.length;
  for (const chip of $("order").children) {
    const at = p.order.indexOf(Number(chip.dataset.who));
    chip.style.width = `${100 / n}%`;
    if (drag?.chip !== chip) chip.style.left = `${at * 100 / n}%`;
    chip.setAttribute("aria-label", `${chip.textContent}，从左数第 ${at + 1} 个，按左右方向键移动`);
  }
}

function move(who, to) {
  const p = use.params();
  p.order = p.order.filter((x) => x !== who);
  p.order.splice(to, 0, who);
  place();
  use.typed();
}

function chip(who, name) {
  const el = make("button", { type: "button", className: "chip" }, make("small", { textContent: String(who + 1) }), name);
  el.dataset.who = who;
  el.onpointerdown = (e) => {
    if (!e.isPrimary || e.button > 0) return;
    el.setPointerCapture(e.pointerId);
    drag = { chip: el, off: e.clientX - el.getBoundingClientRect().left };
    el.classList.add("held");
  };
  el.onpointermove = (e) => {
    if (drag?.chip !== el) return;
    const row = $("order").getBoundingClientRect(), each = row.width / $("order").children.length;
    const x = Math.min(Math.max(e.clientX - row.left - drag.off, 0), row.width - each);
    el.style.left = `${x}px`;
    const to = Math.round(x / each);
    if (to !== use.params().order.indexOf(who)) move(who, to);
  };
  el.onpointerup = el.onpointercancel = () => {
    if (drag?.chip !== el) return;
    drag = null;
    el.classList.remove("held");
    place();
  };
  el.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key], { order } = use.params(), to = order.indexOf(who) + step;
    if (!step || to < 0 || to >= order.length) return;
    e.preventDefault();
    move(who, to);
  };
  return el;
}

/* ---------- 画出来 ---------- */

export function draw() {
  const p = use.params(), n = p.others.length + 1;
  $("roles").replaceChildren(...p.others.map(card));
  $("roleAdd").disabled = n >= MOST;
  $("roleAdd").textContent = n >= MOST ? `最多 ${MOST} 个角色` : "添加角色";
  $("rolePlace").hidden = n < 2;
  $("apart").checked = p.apart;
  $("order").hidden = $("orderHint").hidden = !p.apart;
  $("order").replaceChildren(...p.order.map((who) => chip(who, names(p)[who])));
  place();
  sync();
}

// 多人时人数靠 1girl、1boy 算。内置角色只有名字，不知道是男是女，要问一下
function askCount(p) {
  const all = p.others.length ? [p, ...p.others] : [];
  $("roleCount").replaceChildren(...all.flatMap((role, i) => {
    if (!uncounted(role)) return [];
    const name = names(p)[i], pick = (word, text) => {
      const b = make("button", { type: "button", textContent: text, ariaLabel: `${name} 是${text}` });
      b.onclick = () => { role.character = `${word}, ${role.character}`; role.edited = true; use.changed(); };
      return b;
    };
    return make("div", { className: "count-who" }, make("p", { className: "hint warn", textContent: `${name} 是女生还是男生？不选的话，可能会少画一个人。` }), pick("1girl", "女生"), pick("1boy", "男生"));
  }));
}

export function sync() {
  const p = use.params(), n = p.others.length + 1, tall = p.size === "832x1216";
  askCount(p);
  $("roleWarn").hidden = n <= ENOUGH;
  $("roleWarn").textContent = `已有 ${n} 个角色，效果可能不佳：容易画错人数、特征互相混淆，出图也会更慢。`;
  $("roleTip").hidden = n < 2;
  $("roleTip").textContent = `${tall && n > 2 ? "角色较多时，建议在“画幅”里选横图。" : ""}人数会自动计算，动作和互动写在“画面”里。`;
}

export function start(actions) {
  use = actions;
  $("roleAdd").onclick = add;
  $("apart").onchange = (e) => { use.params().apart = e.target.checked; use.changed(); };
}
