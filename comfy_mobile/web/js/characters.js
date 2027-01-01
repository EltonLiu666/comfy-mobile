// 底模本来就认识的角色：名单和搜索
let list = [];

export async function load() {
  if (!list.length) {
    const r = await fetch("data/characters.json");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    list = (await r.json()).characters.map(([zh, tag]) => ({ zh, tag, zhKey: flat(zh), tagKey: flat(tag) }));
  }
  return list.length;
}

// 忽略大小写、空格和标点，“莱莎琳 施塔特” 和 “莱莎琳・施塔特” 算一样
const flat = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

// 可以输名字，也可以带作品名：“长离 鸣潮”“miku”“原神”
export function search(text, max = 40) {
  const words = text.split(/[\s,，]+/).map(flat).filter(Boolean);
  if (!words.length) return { hits: [], more: 0 };
  const scored = [];
  for (const c of list) {
    if (!words.every((w) => c.zhKey.includes(w) || c.tagKey.includes(w))) continue;
    const first = words[0];
    const exact = c.zhKey === first || c.tagKey === first;
    const starts = c.zhKey.startsWith(first) || c.tagKey.startsWith(first);
    const word = c.tag.split(/[^\p{L}\p{N}]+/u).includes(first);
    scored.push([exact ? 0 : word ? 1 : starts ? 2 : 3, c.zhKey.length, c]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { hits: scored.slice(0, max).map((x) => x[2]), more: Math.max(0, scored.length - max) };
}

// ComfyUI 里普通括号是“加重”，角色名里的要写成 \( \)
export const escapeTag = (tag) => tag.replace(/[()]/g, "\\$&");

const line = (text) => Object.assign(document.createElement("p"), { textContent: text });

// 一个搜索框 input 和它的结果 box。use 里给 recent()（最近用过的）和 pick(选中的)。返回打开名单的函数
export function finder(input, box, use) {
  function find() {
    const text = input.value.trim();
    const { hits, more } = text ? search(text) : { hits: use.recent(), more: 0 };
    const rows = hits.map((c) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: c.zh });
      b.append(Object.assign(document.createElement("small"), { textContent: c.tag }));
      b.onclick = () => {
        input.value = "";
        box.hidden = true;
        input.blur();
        use.pick({ zh: c.zh, tag: c.tag });
      };
      return b;
    });
    if (text && !hits.length) rows.push(line("名单里没有。换个叫法试试，或者改用 LoRA。"));
    if (more) rows.push(line(`还有 ${more} 个，再多输几个字。`));
    if (!text && hits.length) rows.unshift(line("最近用过"));
    box.replaceChildren(...rows);
    box.scrollTop = 0;
    box.hidden = !rows.length || (!text && document.activeElement !== input);
  }
  const open = () => load().then(find).catch(() => {
    box.hidden = false;
    box.replaceChildren(line("角色名单没读到，刷新页面再试。"));
  });
  input.addEventListener("input", find);
  input.addEventListener("focus", () => {
    open();
    // 等键盘弹出来再滚，把搜索框放到最上面，结果才有地方显示
    setTimeout(() => input.scrollIntoView({ block: "start" }), 300);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { input.value = ""; box.hidden = true; }
  });
  return open;
}
