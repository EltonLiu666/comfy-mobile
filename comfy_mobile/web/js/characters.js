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
