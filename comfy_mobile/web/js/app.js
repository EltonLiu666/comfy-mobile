import * as api from "./api.js";
import { canShare, isApple, save } from "./save.js";
import * as offline from "./offline.js";
import * as push from "./push.js";
import * as lock from "./lock.js";
import * as characters from "./characters.js";
import { connect } from "./connection.js";
import * as face from "./face.js";
import * as features from "./features.js";
import * as history from "./history.js";
import * as library from "./library.js";
import * as polish from "./polish.js";
import * as roles from "./roles.js";
import * as seed from "./seed.js";
import * as tasks from "./tasks.js";
import * as update from "./update.js";
import * as zoom from "./zoom.js";
import { DEFAULTS, avoidWords, buildFix, buildWorkflow, defaultNegative, parseNote, people, previousRepair, privateFix, tidy, triggers, upgrade } from "./workflow.js";

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 存不了就算了 */ } },
};

let p = { ...DEFAULTS, ...upgrade(store.get("params", {})) };
// 默认负面词跟着“成人内容”走：开着去掉 nsfw。只动还是默认值的那份，用户改过的不碰。
// 去掉过就记下来；关掉时只有记着、而且没被改过，才把 nsfw 加回去，免得把用户自己删掉 nsfw 的负面词改了
function syncNegative(on) {
  const now = tidy(p.negative), auto = store.get("negativeAuto", false);
  if (on && now === defaultNegative(false)) {
    p.negative = defaultNegative(true);
    store.set("negativeAuto", true);
  } else if (!on && auto && now === defaultNegative(true)) {
    p.negative = defaultNegative(false);
    store.set("negativeAuto", false);
  } else if (auto && now !== defaultNegative(true)) {
    store.set("negativeAuto", false);   // 用户改过了
  }
}
syncNegative(features.on("nsfw"));
let perLora = store.get("perLora", {});   // 每个角色各记一份角色词和强度
let notes = {};
let recent = [];                          // 电脑上最近的图片
let favs = store.get("favs", []);         // 收藏的，原图存在手机里
let tab = "recent";
let shots = [];                           // 下面那排正在显示的
let current = null;                       // 正在看的那张
// 任务记在手机里，网页被重新加载也不会忘
let { jobs, total, done } = { jobs: [], total: 0, done: 0, ...store.get("jobs", {}) };
let round = 0;                            // 按过停止就换一轮，没提交完的不再提交
let remaining = 0;                        // 电脑上一共还有几个任务
let hidden = new Set(store.get("hidden", []));   // 在手机上删掉的图，电脑里的原图不动
const undo = {};                          // 刚清空的内容，按格子记
let online = false;
let tried = false;                        // 连过一次了没有
let fresh = 0;                            // 出好了还没去看的张数

const newSeed = () => Math.floor(Math.random() * 2 ** 50);

/* ---------- 表单 ---------- */

const TEXT = ["scene", "character", "negative", "ckpt"];
const NUMBER = { steps: [1, 60], cfg: [1, 15], seed: [0, Number.MAX_SAFE_INTEGER] };

function fill() {
  for (const k of TEXT) $(k).value = p[k];
  for (const k in NUMBER) $(k).value = p[k];
  $("lora").value = p.lora;
  for (const r of $("source").querySelectorAll("input")) r.checked = r.value === p.source;
  drawOutfits("outfit", p.lora, p.outfit);
  $("strength").value = p.strength;
  $("lock").checked = p.lock;
  $("hires").checked = p.hires;
  for (const k of ["size", "count"]) for (const r of $(k).querySelectorAll("input")) r.checked = r.value === String(p[k]);
  roles.draw();
  sync();
}

function sync() {
  roles.sync();
  $("sourceName").textContent = p.others.length ? "角色 1" : features.on("known") ? "角色" : "角色 LoRA";
  $("strengthOut").value = Number(p.strength).toFixed(2);
  const known = p.source === "known";
  $("loraPicker").hidden = known;
  $("knownPicker").hidden = !known;
  $("strengthRow").hidden = known || !p.lora;
  $("picked").textContent = p.known ? `已选：${p.known.zh}` : "这些角色底模本来就会画，不用 LoRA。";
  $("charHint").textContent = known ? (p.known ? "已自动填好，可以补衣服" : "") : p.lora && notes[p.lora] !== undefined ? "来自同名 txt，可以改" : "";
  p.avoid = avoidOf();
  const avoid = avoidWords(p);
  $("charAvoid").hidden = !avoid;
  $("charAvoid").textContent = `自动避开：${avoid}`;
  $("charReset").hidden = known || !perLora[loraKey()] || !currentNote();
  $("seedText").textContent = p.lock ? `当前种子：${p.seed}` : "重复使用同一种子，方便对比不同提示词";
  $("go").textContent = p.count > 1 ? `出 ${p.count} 张` : "出图";
  $("go").disabled = !online || !p.ckpt;
  store.set("params", p);
  seed.draw();
}

const setsOf = (name) => (notes[name] !== undefined ? parseNote(notes[name]).sets : []);
const loraKey = () => (p.outfit ? `${p.lora}|${p.outfit}` : p.lora);

// 当前 LoRA（和当前服装）在 txt 里写的内容
function currentNote() {
  if (notes[p.lora] === undefined) return null;
  const note = parseNote(notes[p.lora]);
  return note.sets.find((x) => x.name === p.outfit) ?? note;
}

// txt 里“不要”的词，所有角色的合在一起
function avoidOf() {
  return [p.source === "lora" && p.lora ? currentNote()?.avoid : "", ...roles.avoid(p)].filter(Boolean).join(", ");
}

// 上次选的那套还在就用它，不然用第一套
function defaultOutfit() {
  const names = setsOf(p.lora).map((x) => x.name);
  const last = store.get("outfits", {})[p.lora];
  return names.includes(last) ? last : names[0] ?? "";
}

function switchOutfit(name) {
  rememberLora();
  p.outfit = name;
  store.set("outfits", { ...store.get("outfits", {}), [p.lora]: name });
  restoreLora();
}

function drawOutfits(id, lora, chosen) {
  const sets = setsOf(lora);
  $(id).hidden = !sets.length;
  $(id).replaceChildren(...sets.map(({ name }) => {
    const label = document.createElement("label");
    label.append(Object.assign(document.createElement("input"), { type: "radio", name: id, value: name, checked: name === chosen }), name);
    return label;
  }));
}

// 先记下当前角色改过的词，再换到别的角色
function rememberLora() {
  if (p.source === "known") {
    if (!p.known) return;
    const key = `known:${p.known.tag}`;
    if (p.character === characters.escapeTag(p.known.tag)) delete perLora[key];
    else perLora[key] = { character: p.character };
    return store.set("perLora", perLora);
  }
  const note = currentNote();
  const key = loraKey();
  // 跟 txt 一样就不另外记，这样以后改 txt 能生效
  if (note && note.words === p.character && (note.strength ?? 0.8) === p.strength) delete perLora[key];
  else perLora[key] = { character: p.character, strength: p.strength };
  store.set("perLora", perLora);
}

// 换 LoRA 时角色词跟着换，画面保持不动
function switchLora(name) {
  rememberLora();
  p.lora = name;
  p.outfit = defaultOutfit();
  restoreLora();
}

function restoreLora() {
  const saved = perLora[loraKey()];
  const note = currentNote();
  p.character = saved?.character || note?.words || "";
  p.strength = saved?.strength ?? note?.strength ?? 0.8;
  fill();
  checkLora();
}

function restoreKnown() {
  p.character = p.known ? perLora[`known:${p.known.tag}`]?.character || characters.escapeTag(p.known.tag) : "";
  fill();
}

function switchSource(source) {
  rememberLora();
  p.source = source;
  if (source === "known") { restoreKnown(); openFinder(); } else restoreLora();
}

function pick({ zh, tag }) {
  rememberLora();
  p.known = { zh, tag };
  usedCharacter(p.known);
  restoreKnown();
}

// 最近用过的内置角色，所有角色共用
const recentCharacters = () => store.get("recent", []);
const usedCharacter = (c) => store.set("recent", [c, ...recentCharacters().filter((x) => x.tag !== c.tag)].slice(0, 8));
const openFinder = characters.finder($("find"), $("found"), { recent: recentCharacters, pick });

async function checkLora() {
  const name = p.lora;
  const wrong = name.match(/anima|pony|flux|sd1\.?5/i)?.[0];
  const base = name ? await api.loraBase(name) : "";
  if (name !== p.lora) return;
  const bad = wrong || (base && !/sdxl/i.test(base) ? base : "");
  $("loraWarn").hidden = !bad;
  $("loraWarn").textContent = bad ? `这个 LoRA 像是给 ${bad} 用的，跟 Illustrious 或 WAI 可能不通用。` : "";
}

// label 决定每一项显示什么，不给就显示文件名
function choices(select, list, wanted, blank, label = (n) => n.replace(/\.safetensors$/, "")) {
  select.replaceChildren(...(blank ? [new Option(blank, "")] : []), ...list.map((n) => new Option(label(n), n)));
  return list.includes(wanted) ? wanted : blank ? "" : list[0] ?? "";
}

/* ---------- 切换页面 ---------- */

function turnTo(page) {
  $("main").dataset.view = page;
  for (const b of $("nav").querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === page));
  if (page === "shots") { fresh = 0; drawFresh(); }
  if (page === "lib") history.draw();
  refreshStatus();
  scrollTo({ top: 0 });
}
function drawFresh() { $("fresh").hidden = !fresh; $("fresh").textContent = fresh; }
$("nav").addEventListener("click", (e) => { if (e.target.dataset.view) turnTo(e.target.dataset.view); });
// 点了通知：直接看图
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data === "shots") turnTo("shots"); });

// 左右划：提示词、提示词库、图片、锁屏，顺序跟导航栏一样
const PAGES = ["form", "lib", "shots"];
let touch = null;
addEventListener("touchstart", (e) => {
  const t = e.touches[0];
  // 这些地方自己要横着滑，弹窗开着时也不管
  const busy = e.touches.length > 1 || document.querySelector("dialog[open]") || e.target.closest?.('.strip, .order, input[type="range"], select, textarea:focus, input:focus');
  touch = busy ? null : { x: t.clientX, y: t.clientY, at: Date.now() };
}, { passive: true });
addEventListener("touchcancel", () => { touch = null; });
addEventListener("touchend", (e) => {
  const from = touch;
  touch = null;
  if (!from || e.touches.length) return;
  const x = e.changedTouches[0].clientX - from.x, y = e.changedTouches[0].clientY - from.y;
  if (Math.abs(x) < 60 || Math.abs(x) < Math.abs(y) * 1.7 || Date.now() - from.at > 700) return;
  const pages = PAGES.filter((n) => n !== "lib" || features.on("library"));
  const at = pages.indexOf($("main").dataset.view);
  if (x < 0) { if (at < pages.length - 1) slideTo(pages[at + 1], "next"); else if (features.on("cover")) lock.hideNow(); }
  else if (at > 0) slideTo(pages[at - 1], "prev");
}, { passive: true });

function slideTo(page, way) {
  document.activeElement?.blur?.();
  turnTo(page);
  $("main").classList.remove("next", "prev");
  void $("main").offsetWidth;   // 让动画每次都从头放
  $("main").classList.add(way);
}
$("main").addEventListener("animationend", () => $("main").classList.remove("next", "prev"));

/* ---------- 图片 ---------- */

function show(src, size) {
  const [w, h] = (size ?? p.size).split("x").map(Number);
  $("frame").style.setProperty("--ratio", `${w} / ${h}`);
  $("frame").classList.toggle("landscape", w > h);
  if (src) $("shot").src = src;
  $("shot").hidden = !src;
  $("empty").hidden = Boolean(src);
}

function select(shot) {
  current = shot;
  $("frame").disabled = !shot;
  show(shot && api.imageUrl(shot, true), shot?.params?.size);
  const key = shot && shotKey(shot);
  for (const b of $("strip").children) b.setAttribute("aria-current", String(b.dataset.key === key));
}

// 带上种子，免得电脑上清空文件夹后，同名的新图也被藏起来
const shotKey = (s) => `${s.name}|${s.params?.seed ?? ""}`;

function saveHidden() {
  store.set("hidden", [...hidden].slice(-3000));
  $("restore").hidden = !hidden.size;
  $("restore").textContent = `恢复已从手机移走的 ${hidden.size} 张图片`;
}

function tip(text) { $("tip").textContent = text; $("tip").hidden = !text; }

// 知道电脑没开就直接用手机里的，不去等
const fullUrl = (s) => api.imageUrl(s) + (online ? "" : "&offline=1");
const isFav = (s) => favs.some((f) => shotKey(f) === shotKey(s));

function drawFav() {
  const on = current && isFav(current);
  $("fav").hidden = !offline.enabled();
  $("fav").setAttribute("aria-pressed", String(Boolean(on)));
  $("fav").textContent = on ? "已收藏" : "收藏";
}

function view(shot) {
  $("big").src = fullUrl(shot);
  tip(!online && !isFav(shot) && offline.enabled() ? "电脑没开，这是手机里的压缩版" : isApple && !canShare ? "长按图片，选“存储到照片”就进相册" : "");
  drawFav();
  $("reuse").hidden = !shot.params;
  $("face").hidden = !shot.params;
  if (face.active()) face.close();
}

async function loadShots(jump) {
  recent = (await api.images()).filter((s) => !hidden.has(shotKey(s))).slice(0, 200);
  if (jump) tab = "recent";
  draw(jump);
  if (!offline.enabled()) return;
  store.set("recentShots", recent);
  offline.sync([...recent, ...favs]).then(drawOffline).catch(() => {});
}

function draw(jump) {
  if (!favs.length) tab = "recent";
  shots = tab === "favs" ? favs : recent;
  $("tabs").hidden = !favs.length;
  $("favTab").textContent = `收藏 ${favs.length}`;
  for (const b of $("tabs").children) b.setAttribute("aria-pressed", String(b.dataset.tab === tab));
  $("strip").replaceChildren(...shots.map((s, i) => thumb(s, i, () => select(s))));
  $("manage").hidden = !shots.length;
  if (jump || !current || !shots.some((s) => shotKey(s) === shotKey(current))) select(shots[0] ?? null);
  else select(current);
}

function thumb(s, i, click) {
  const b = Object.assign(document.createElement("button"), { type: "button", onclick: click });
  b.dataset.key = shotKey(s);
  b.setAttribute("aria-label", `第 ${i + 1} 张`);
  const img = Object.assign(new Image(), { loading: "lazy", decoding: "async", alt: "" });
  img.onerror = () => { img.onerror = null; img.src = api.imageUrl(s, true); };   // 没有小图就用预览图
  img.src = api.thumbUrl(s);
  b.append(img);
  return b;
}

/* ---------- 出图 ---------- */

function notice(text) { $("notice").textContent = text ?? ""; $("notice").hidden = !text; }

function explain(e) {
  const text = [e.exception_type, e.exception_message, e.message].filter(Boolean).join(" ");
  if (/out of memory|OutOfMemory/i.test(text)) return "显存不够。关掉“高清重绘”，或者关掉电脑上的游戏再试。";
  if (/not in list/i.test(JSON.stringify(e))) return "电脑上找不到选中的底模或 LoRA。刷新页面，重新选一次。";
  return `没出成：${text.trim().slice(0, 300) || "电脑上的 ComfyUI 没有说明原因，去黑色窗口看一眼。"}`;
}

const twoPass = {};   // 每个任务自己是不是放大重绘，免得中途拨开关把进度算错
let part = 0;     // 这一张出到哪了，0 到 1
let ahead = 0;    // 这一张前面还排着几个别的设备的
let countTimer = 0;
function progress(fraction) { part = fraction; refreshStatus(); tasks.progress(); }

function refreshStatus() {
  store.set("jobs", { jobs, total, done });
  const busy = jobs.length > 0;
  $("stop").hidden = !online || !busy;   // 只能停这台设备自己提交的
  let text = "";
  if (!online) text = restarting ? "ComfyUI 正在重启" : busy ? "正在重新连接，电脑还在继续出图" : !tried ? "正在连接电脑" : offline.enabled() ? "电脑没开，可以看手机里存的图" : "连不上电脑，正在重试";
  else if (busy) text = `第 ${done + 1} 张，共 ${total} 张，${part ? `${Math.round(part * 100)}%` : ahead ? `前面还有 ${ahead} 个` : "准备中"}`;
  else if (remaining) text = `电脑上还有 ${remaining} 个别处提交的任务`;
  $("status").textContent = text;
  $("job").hidden = !text;
  $("tasksOpen").hidden = !online;
  $("reconnect").hidden = online || !tried || Boolean(restarting);
  $("track").hidden = !busy;
  $("track").firstElementChild.style.width = `${part * 100}%`;
  $("track").setAttribute("aria-valuenow", String(Math.round(part * 100)));
}

// 任务列表里的名字：角色，再加上画面里写的词，一眼能认出是哪张
const REPAIR = { whole: "整张", face: "脸和头发", hand: "手、手臂", body: "身体、衣服", leg: "腿、脚", back: "背景", logic: "逻辑重修" };
// 一个 LoRA 和内置角色都没用，就算没有角色
const whoIsIn = (used) => (people(used).some((r) => r.lora || r.source === "known") || used.source === "known" ? roles.names(used) : []);
function taskName(used, extra = "") {
  const who = whoIsIn(used).join("、") || "出图";
  return { title: [who, extra].filter(Boolean).join(" · "), detail: tidy(used.scene).slice(0, 80), name: who === "出图" ? "" : who, label: extra };
}

// 取消这台手机的任务。先从账上划掉，不然电脑回的“已中断”会被当成出完一张
async function cancelMine(ids) {
  const before = { jobs, total, part };
  jobs = jobs.filter((id) => !ids.includes(id));
  total -= before.jobs.length - jobs.length;
  if (ids.includes(before.jobs[0])) part = 0;
  try { await api.cancel(ids); seed.forget(ids); } catch (e) {
    jobs = [...before.jobs.filter((id) => ids.includes(id)), ...jobs];
    ({ total, part } = before);
    throw e;
  } finally { refreshStatus(); }
  loadShots(false).catch(() => {});   // 可能刚好在取消前出完了
}

async function go() {
  notice();
  $("go").disabled = true;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  rememberLora();
  if (!jobs.length) total = done = 0;
  const mine = round;
  const planned = p.count;
  let sent = 0;
  total += planned;
  try {
    for (let i = 0; i < planned && mine === round; i++) {
      const number = p.lock ? p.seed + i : newSeed();
      const used = { ...p, seed: number }, graph = buildWorkflow(used, number);
      const id = await api.submit(graph, used, taskName(used, planned > 1 ? `${i + 1}/${planned}` : ""));
      if (mine !== round) { await api.cancel([id]); break; }
      twoPass[id] = used.hires;
      seed.remember(id, graph);
      jobs.push(id);
      if (!sent++ && features.on("library")) history.record(used);
      refreshStatus();
    }
  } catch (e) {
    total -= planned - sent;
    const node = Object.values(e.body?.node_errors ?? {})[0]?.errors?.[0];
    notice(explain(node ? { message: `${node.message} ${node.details}` } : e.body?.error ?? e));
  }
  sync();
  refreshStatus();
}

async function finish(id, error) {
  if (!jobs.includes(id)) return;
  jobs = jobs.filter((j) => j !== id);
  done++;
  push.looking();
  progress(0);
  if (error) { notice(explain(error)); seed.forget([id]); }
  // 正在翻旧图就别打断，新的加进下面那排就行
  const looking = $("main").dataset.view === "shots" && current && shots[0] && shotKey(current) !== shotKey(shots[0]);
  if (!error && $("main").dataset.view !== "shots") { fresh++; drawFresh(); }
  await loadShots(!error && !looking).catch(() => {});
}

// 锁屏或断线时会漏消息，回来对一遍账
async function catchUp() {
  if (!jobs.length) return;
  try {
    const alive = (await api.queue()).map((task) => task.id);
    ahead = Math.max(0, alive.indexOf(jobs[0]));
    refreshStatus();
    for (const id of jobs.filter((j) => !alive.includes(j))) {
      const h = (await api.history(id))[id];
      const failed = h?.status?.messages?.find((m) => m[0] === "execution_error")?.[1];
      await finish(id, failed);
    }
  } catch { /* 还没连上，下次再试 */ }
}

function onMessage({ type, data }) {
  if (type === "mobile_update") return update.arrived(data);   // 电脑查到了新版
  if (type === "status") {
    remaining = data.status?.exec_info?.queue_remaining ?? remaining;
    tasks.draw();
    // 队伍变了，重新数前面还有几个。一次提交好多张时会连着变，等停下来再数
    clearTimeout(countTimer);
    countTimer = setTimeout(catchUp, 300);
    return refreshStatus();
  }
  const mine = jobs.includes(data?.prompt_id);
  if (type === "progress" && mine) {
    const part = data.value / data.max;
    // 放大重绘有两段采样，合成一条进度
    const whole = !(twoPass[data.prompt_id] ?? p.hires) ? part : String(data.node) === "11" ? 0.6 + part * 0.4 : part * 0.6;
    progress(whole);
  } else if (type === "execution_success") finish(data.prompt_id);
  else if (type === "execution_error") finish(data.prompt_id, data);
  else if (type === "execution_interrupted") { seed.forget([data.prompt_id]); finish(data.prompt_id); }
}

/* ---------- 绑定 ---------- */

for (const k of TEXT) $(k).addEventListener("input", (e) => {
  p[k] = e.target.value;
  if (k in undo) { delete undo[k]; clearLabel(k); }
  if (k === "character") rememberLora();
  sync();
});
for (const k in NUMBER) $(k).addEventListener("change", (e) => {
  const [min, max] = NUMBER[k];
  const v = Number(e.target.value);
  p[k] = e.target.value === "" || Number.isNaN(v) ? DEFAULTS[k] : Math.min(max, Math.max(min, k === "cfg" ? v : Math.round(v)));
  if (k === "seed") p.lock = true;
  fill();
});
$("strength").addEventListener("input", (e) => { p.strength = Number(e.target.value); rememberLora(); sync(); });
$("charReset").onclick = () => { delete perLora[loraKey()]; store.set("perLora", perLora); restoreLora(); };
$("outfit").addEventListener("change", (e) => switchOutfit(e.target.value));
$("source").addEventListener("change", (e) => switchSource(e.target.value));
$("lora").addEventListener("change", (e) => switchLora(e.target.value));
$("hires").addEventListener("change", (e) => { p.hires = e.target.checked; sync(); });
$("lock").addEventListener("change", (e) => {
  p.lock = e.target.checked;
  // 锁定的是眼前这张图的种子
  if (p.lock) p.seed = current?.params?.seed ?? (p.seed || newSeed());
  fill();
});
$("size").addEventListener("change", (e) => { p.size = e.target.value; sync(); if (!current) show(null); });
$("count").addEventListener("change", (e) => { p.count = Number(e.target.value); sync(); });

$("go").onclick = go;
$("stop").onclick = async () => {
  $("stop").disabled = true;
  round++;   // 还没提交完的那几张也不再提交
  try {
    await cancelMine([...jobs]);
    notice();
  } catch { notice("没停成，电脑没有回应。再点一次“终止任务”。"); }
  $("stop").disabled = false;
  refreshStatus();
  loadShots(true).catch(() => {});
};
seed.start({
  store,
  graphs: () => (p.lock && p.ckpt ? Array.from({ length: p.count }, (_, i) => buildWorkflow({ ...p, seed: p.seed + i }, p.seed + i)) : []),
  renew() { p.seed = newSeed(); fill(); },
});
tasks.start({
  queue: api.queue,
  mine: () => jobs,
  progress: () => part,
  cancelMine(ids) {
    if (ids.length === jobs.length) round++;   // 全部取消时，还没提交完的也不再提交
    return cancelMine(ids);
  },
  cancelOther: (id) => api.cancel([id]),
});
// 每个按钮只管自己那一格，角色词不动；清空或粘贴之后再点一下能撤销
function clearLabel(k) {
  document.querySelector(`[data-clear="${k}"]`).textContent = k in undo ? "撤销" : "清空";
}
for (const b of document.querySelectorAll("[data-clear]")) b.onclick = () => {
  const k = b.dataset.clear;
  if (k in undo) { p[k] = undo[k]; delete undo[k]; }
  else if (p[k]) { undo[k] = p[k]; p[k] = ""; }
  clearLabel(k);
  fill();
};
function flash(b, text) {
  const was = b.dataset.label ??= b.textContent;
  b.textContent = text;
  clearTimeout(b.timer);
  b.timer = setTimeout(() => { b.textContent = was; }, 1200);
}

for (const b of document.querySelectorAll("[data-copy]")) b.onclick = async () => {
  const box = $(b.dataset.copy);
  if (!box.value) return flash(b, "是空的");
  try { await navigator.clipboard.writeText(box.value); }
  catch {
    // http 地址下没有新接口，用老办法
    box.select();
    const ok = document.execCommand("copy");
    box.blur();
    if (!ok) return flash(b, "没复制上");
  }
  flash(b, "已复制");
};

for (const b of document.querySelectorAll("[data-paste]")) b.onclick = async () => {
  const k = b.dataset.paste;
  let text;
  try { text = (await navigator.clipboard.readText()).trim(); }
  catch { return flash(b, "没粘贴"); }
  if (!text) return flash(b, "没有文字");
  if (text === p[k]) return flash(b, "已粘贴");
  undo[k] = p[k];
  p[k] = text;
  clearLabel(k);
  fill();
  flash(b, "已粘贴");
};

/* ---------- 修图 ---------- */

face.start({
  async start(shot, b) {
    if (!online) return "电脑没连上，修不了。";
    // 旧图的参数可能不全；底模换过名字就用现在的
    const used = { ...DEFAULTS, ...upgrade(shot.params) };
    if (!choicesHas("ckpt", used.ckpt)) used.ckpt = p.ckpt;
    // 私处修复不加载 LoRA，所以不用检查原来的 LoRA 还在不在
    const need = b.kind === "whole" ? people(used).map((x) => x.lora) : b.kind === "back" || b.kind === "logic" || b.who === -1 || privateFix(b) ? [] : [people(used)[b.who].lora];
    const lost = need.find((lora) => lora && !choicesHas("lora", lora));
    if (lost) return `电脑上找不到这张图用的 LoRA：${lost}。${b.kind === "whole" ? "" : "角色选“不选”就能修，只是不用它"}`;
    b.trigger = triggers(notes[people(used)[b.who]?.lora]);
    try {
      const part = privateFix(b) ? "私处" : REPAIR[b.kind];   // 任务列表里的私处修复用中性的名字
      const id = await api.submit(buildFix(used, shot.name, b, newSeed()), shot.params, taskName(used, ["修复", part].filter(Boolean).join(" ")));
      if (!jobs.length) total = done = 0;
      twoPass[id] = false;
      jobs.push(id);
      total++;
    } catch (e) {
      const node = Object.values(e.body?.node_errors ?? {})[0]?.errors?.[0];
      if (/Invalid image file/i.test(JSON.stringify(e.body ?? ""))) return "电脑上找不到这张原图，可能已经删了。";
      return node ? explain({ message: `${node.message} ${node.details}` }) : "没交上去，电脑没有回应。再点一次试试。";
    }
    face.close();
    $("viewer").close();
    select(shots[0]);   // 停在最新一张，修好的那张出来后会直接显示
    refreshStatus();
    return "";
  },
});
$("face").onclick = async () => {
  const shot = current;
  face.open(shot);
  api.cutout().then(face.setCutout);   // 每次都问，刚放进去的模型马上能用
  let found = null;
  try { found = await previousRepairOf(shot); } catch { found = null; }
  if (face.active() && current === shot) face.setPrevious(found);
};

// 读 PNG 里的 prompt 文本块，找出上一次区域修复的框
async function promptOf(shot) {
  const r = await fetch(api.imageUrl(shot));
  return r.ok ? pngPrompt(new Uint8Array(await r.arrayBuffer())) : null;
}
async function previousRepairOf(shot) {
  const graph = await promptOf(shot);
  return graph ? previousRepair(graph) : null;
}

function pngPrompt(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin = new TextDecoder("latin1");
  let at = 8;
  while (at + 8 <= bytes.length) {
    const size = view.getUint32(at), type = latin.decode(bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + size);
    if (type === "tEXt" || type === "iTXt") {
      const zero = data.indexOf(0);
      const key = latin.decode(data.subarray(0, zero));
      if (key === "prompt") {
        let body = data.subarray(zero + 1);
        if (type === "iTXt") {
          if (body[0] === 1) return null;
          body = body.subarray(2);
          body = body.subarray(body.indexOf(0) + 1);
          body = body.subarray(body.indexOf(0) + 1);
        }
        try { return JSON.parse(new TextDecoder().decode(body)); } catch { return null; }
      }
    }
    if (type === "IEND") break;
    at += 12 + size;
  }
  return null;
}

$("viewer").addEventListener("close", () => { if (face.active()) face.close(); });

/* ---------- 角色 2 起 ---------- */

let loraList = [];   // 电脑上有的 LoRA
roles.start({
  params: () => p,
  notes: () => notes,
  loras: () => loraList,
  recent: recentCharacters,
  usedCharacter,
  changed: fill,   // 加减角色、换 LoRA，整页重画
  typed: sync,     // 只是打字、拖动，不重画，免得输入框失去焦点
});

/* ---------- 功能开关 ---------- */

features.start({
  params: () => p,
  defaults: DEFAULTS,
  changed(id, on, patch) {
    if (id === "known" && !on) { if (p.source === "known") switchSource("lora"); roles.onlyLora(); }
    if (id === "nsfw") syncNegative(on);
    if (id === "library" && !on && $("main").dataset.view === "lib") turnTo("form");
    p = { ...p, ...upgrade({ others: p.others, order: p.order, apart: p.apart, ...("lora2" in patch ? { others: undefined } : {}), ...patch }) };
    if (loaded) roles.check(p);   // 收起来之后，电脑上可能已经删了那个 LoRA
    fill();
  },
});

/* ---------- 提示词库 ---------- */

async function copyText(text, b) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    // http 地址下没有新接口，借一个临时的框来复制
    const box = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
    (b.closest("dialog") ?? document.body).append(box);   // 弹窗开着时，外面的框选不中
    box.select();
    const ok = document.execCommand("copy");
    box.remove();
    if (!ok) return flash(b, "没复制上");
  }
  flash(b, "已复制");
}

// 接在后面，原来写的不动；已经有这一整段就返回空，不重复加
function joined(old, text) {
  const add = tidy(text), before = old.replace(/[\s,，]+$/, "");
  if (`, ${tidy(old)}, `.includes(`, ${add}, `)) return null;
  return before ? `${before}, ${add}` : add;
}
// k 是 scene（画面）或 negative（负面）
function addTo(k, text) {
  const next = joined(p[k], text);
  if (next === null) return false;
  undo[k] = p[k];
  p[k] = next;
  clearLabel(k);
  fill();
  return true;
}
const addToScene = (text) => addTo("scene", text);
// i 是第几个角色，0 是角色 1
function addToRole(i, text) {
  const role = i ? p.others[i - 1] : p, next = joined(role.character, text);
  if (next === null) return false;
  role.character = next;
  if (i) role.edited = true; else rememberLora();
  fill();
  return true;
}
// 先问粘贴到哪里，再接上去
function paste(text, b) {
  const who = whoIsIn(p);
  const places = [["画面", () => addToScene(text)], ["不想出现的内容", () => addTo("negative", text)],
    ...people(p).map((_, i) => [who[i] ? `${who[i]} 的角色词` : p.others.length ? `角色 ${i + 1} 的角色词` : "角色词", () => addToRole(i, text)])];
  $("pasteTo").replaceChildren(...places.map(([name, add]) => Object.assign(document.createElement("button"), {
    type: "button", textContent: name,
    onclick() { $("paster").close(); flash(b, add() ? "已粘贴" : "已经有了"); },
  })));
  $("paster").showModal();
  $("paster").focus();
}
$("pasteCancel").onclick = () => $("paster").close();
library.start({ copy: copyText, paste });
history.start({
  names: whoIsIn,
  copy: copyText,
  load({ time, ...item }) {
    history.record(p);   // 现在写的也记一条，导错了还能找回来
    takeOver({ ...p, ...upgrade(structuredClone(item)) }, "这条记录");
  },
});
// 角色词也给模型看，免得补出来的跟角色对不上；加只加到画面里
polish.start({
  input: () => ({ scene: p.scene, character: people(p).map((x) => x.character).filter(Boolean).join(", "), nsfw: features.on("nsfw") }),
  add: addToScene,
});

$("free").onclick = async () => {
  if (jobs.length) { $("freeText").textContent = "正在出图，等它出完或者先点停止。"; return; }
  try { await api.free(); $("freeText").textContent = "已释放。下次出图会重新加载模型。"; }
  catch { $("freeText").textContent = "没释放成，电脑没有回应。"; }
};
$("reload").onclick = async () => {
  $("reload").disabled = true;
  // 顺便看看离线用的后台脚本有没有新版，最多等两秒
  const update = navigator.serviceWorker?.getRegistration("/m/").then((r) => r?.update());
  await Promise.race([update, new Promise((done) => setTimeout(done, 2000))]).catch(() => {});
  location.reload();
};

// 重启：等它断开，再等它连回来
let restarting = "";   // "" 没在重启，"asked" 已经叫它重启，"down" 已经断开
let restartTimer;
let updating = false;  // 这次重启是为了更新
$("restart").onclick = async () => {
  const say = (text) => { $("restartText").textContent = text; };
  if (!online) return say("电脑没连上，重启不了。");
  if ((jobs.length || remaining) && !confirm("还有图没出完，重启会断掉。要重启吗？")) return;
  $("restart").disabled = true;
  try {
    if (await api.restart()) {
      restarting = "asked";
      round++;
      jobs = [];
      remaining = 0;
      progress(0);
      say("正在重启，一般要半分钟到一分钟");
      restartTimer = setTimeout(() => {
        restarting = "";
        $("restart").disabled = false;
        say("等了三分钟还没好，去电脑上看一眼黑色窗口。");
      }, 180_000);
      return;
    }
    say("这次要去电脑上关掉黑色窗口，再打开一次，以后就能在这里重启了。");
  } catch { say("没重启成，电脑没有回应。"); }
  $("restart").disabled = false;
};
update.start({
  reload: () => $("reload").click(),
  async restart(say) {
    const before = $("restartText").textContent;
    updating = true;
    await $("restart").onclick();
    if (restarting) return say("正在重启，完成后会自动刷新页面");
    updating = false;
    const after = $("restartText").textContent;
    say(after === before ? "已取消。重启后新版本才会生效" : after);
  },
});
function restartStep(on) {
  if (!on && restarting === "asked") restarting = "down";
  if (!on || restarting !== "down") return;
  restarting = "";
  clearTimeout(restartTimer);
  loaded = false;   // 底模和 LoRA 名单重新读
  $("restart").disabled = false;
  $("restartText").textContent = "重启好了。";
  if (updating) location.reload();   // 更新后网页也要换新的
}

$("frame").onclick = () => {
  if (!current) return;
  view(current);
  $("viewer").showModal();
  $("viewer").focus();
};

// 大图左右划：往左划看下一张，往右划看上一张，图跟着手指走。正在修复或者放大了看的时候不管
let pan = null, gliding = false;
const pause = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const beside = (step) => shots[shots.findIndex((s) => current && shotKey(s) === shotKey(current)) + step];
const shift = (x) => { $("big").style.transform = x ? `translateX(${x}px)` : ""; };

async function glide(x) {
  $("big").classList.add("glide");
  shift(x);
  await pause(170);
  $("big").classList.remove("glide");
}

async function flip(step) {
  const next = beside(step);
  if (gliding || !next) return glide(0);
  gliding = true;
  try {
    const ready = Object.assign(new Image(), { src: fullUrl(next) }).decode().catch(() => {});
    await glide(-step * innerWidth);
    await Promise.race([ready, pause(1500)]);   // 先等图下好，免得闪一下旧的
    if (!$("viewer").open) return;
    select(next);
    view(next);
    $("strip").querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    await Promise.race([$("big").decode().catch(() => {}), pause(500)]);
    shift(step * innerWidth);
    void $("big").offsetWidth;
    await glide(0);
    const after = beside(step);
    if (after) new Image().src = fullUrl(after);   // 顺手把再下一张也下好
  } finally { gliding = false; shift(0); }
}

// 大图双击：马上糊住。只糊不锁，误触了也不用重新解锁
let tapped = { at: 0, x: 0, y: 0 };
$("big").addEventListener("click", (e) => {
  const twice = e.timeStamp - tapped.at < 350 && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) < 40;
  tapped = twice ? { at: 0, x: 0, y: 0 } : { at: e.timeStamp, x: e.clientX, y: e.clientY };
  if (twice && features.on("cover") && !face.active()) lock.coverNow();
});

$("big").addEventListener("touchstart", (e) => {
  const t = e.touches[0];
  if (pan?.on) shift(0);   // 又来一根手指，是要放大
  pan = e.touches.length > 1 || zoom.scale() > 1 || gliding || face.active() ? null : { x: t.clientX, y: t.clientY, at: Date.now(), by: 0 };
}, { passive: true });
$("big").addEventListener("touchmove", (e) => {
  if (!pan) return;
  const x = e.touches[0].clientX - pan.x, y = e.touches[0].clientY - pan.y;
  if (!pan.on && Math.hypot(x, y) < 10) return;
  if (!pan.on && Math.abs(x) < Math.abs(y)) { pan = null; return; }
  pan.on = true;
  pan.by = x;
  shift(beside(x < 0 ? 1 : -1) ? x : x / 4);   // 到头了就拉不动
}, { passive: true });
$("big").addEventListener("touchcancel", () => { if (pan?.on) glide(0); pan = null; });
$("big").addEventListener("touchend", () => {
  const was = pan;
  pan = null;
  if (!was?.on) return;
  const quick = Date.now() - was.at < 300 && Math.abs(was.by) > 30;
  if (quick || Math.abs(was.by) > innerWidth / 4) flip(was.by < 0 ? 1 : -1);
  else glide(0);
});

// 双指缩放。修复时选框记的是图上的位置，图片缩放、挪动后按新位置重画，框住的还是同一块
zoom.start({ changed: face.refresh, taken: face.letGo });

// 从手机上移走这些图，返回接下来该看的那张。电脑上还有原图的要记下来，免得又冒出来
function removeShots(gone, onPc = true) {
  const keys = new Set(gone.map(shotKey));
  const kept = (s) => !keys.has(shotKey(s));
  const i = Math.max(shots.findIndex((s) => current && shotKey(s) === shotKey(current)), 0);
  const next = shots.slice(i).find(kept) ?? shots.slice(0, i).findLast(kept) ?? null;
  if (onPc) for (const k of keys) hidden.add(k);
  saveHidden();
  recent = recent.filter(kept);
  favs = favs.filter(kept);
  store.set("favs", favs);
  if (offline.enabled()) store.set("recentShots", recent);
  offline.forget(gone).then(drawOffline).catch(() => {});
  current = next;
  draw();
  return current;
}

// 问删哪边。弹窗关掉后才往下走，删掉了哪些看 shots 就知道
let erasing = [];
function erase(gone) {
  erasing = gone;
  const n = gone.filter(isFav).length;
  $("eraseTitle").textContent = gone.length > 1 ? `删除 ${gone.length} 张图` : "删除这张图";
  $("eraseText").textContent = [
    n ? (gone.length > 1 ? `里面有 ${n} 张收藏的，手机里的原图也会删掉。` : "这张收藏了，手机里的原图也会删掉。") : "",
    online ? "电脑上删的会放进回收站。" : "电脑没连上，现在只能从手机移走。",
  ].join("");
  eraseBusy(false);
  $("eraser").showModal();
  $("eraser").focus();
  return new Promise((closed) => $("eraser").addEventListener("close", closed, { once: true }));
}
function eraseBusy(on) {
  $("erasePhone").disabled = $("eraseCancel").disabled = on;
  $("eraseBoth").disabled = on || !online;
}
$("eraser").addEventListener("cancel", (e) => { if ($("eraseCancel").disabled) e.preventDefault(); });
$("eraseCancel").onclick = () => $("eraser").close();
$("erasePhone").onclick = () => { removeShots(erasing); $("eraser").close(); };
$("eraseBoth").onclick = async () => {
  eraseBusy(true);
  $("eraseText").textContent = "正在删电脑上的图";
  try {
    const { done, failed } = await api.remove(erasing);
    removeShots(erasing.filter((s) => done.includes(s.name)), false);
    erasing = erasing.filter((s) => failed.includes(s.name));
    if (!erasing.length) return $("eraser").close();
    $("eraseText").textContent = `有 ${erasing.length} 张电脑上没删成，可能正被别的程序打开。可以再试，或者只从手机移走。`;
  } catch (e) {
    $("eraseText").textContent = e.message === "old" ? "重启一次电脑上的 ComfyUI 才能用。" : "电脑没有回应，再试一次。";
  }
  eraseBusy(false);
};

/* ---------- 收藏和离线 ---------- */

async function addFavs(list, say) {
  let failed = 0;
  const fresh = list.filter((s) => !isFav(s));
  for (const [i, s] of fresh.entries()) {
    if (fresh.length > 1) say(`正在收藏 ${i + 1} / ${fresh.length}`);
    try {
      if (!online) throw new Error("offline");
      await offline.keep(s);
      favs = [{ name: s.name, params: s.params }, ...favs];
      store.set("favs", favs);
    } catch { failed++; }
  }
  draw();
  drawOffline();
  if (failed) return online ? `有 ${failed} 张没收藏上，可能是手机空间不够` : "要连上电脑才能收藏原图";
  return fresh.length > 1 ? `收藏了 ${fresh.length} 张` : "已收藏，原图存在手机里了";
}

$("fav").onclick = async () => {
  const shot = current;
  $("fav").disabled = true;
  if (!isFav(shot)) tip(await addFavs([shot], tip));
  else if (recent.some((s) => shotKey(s) === shotKey(shot)) || confirm("这张不在最近的图里了，取消收藏后手机上就看不到了。要取消吗？")) {
    favs = favs.filter((s) => shotKey(s) !== shotKey(shot));
    store.set("favs", favs);
    await offline.unkeep(shot);
    tip("已取消收藏");
    draw();
    drawOffline();
    if (current) $("big").src = fullUrl(current); else $("viewer").close();
  }
  drawFav();
  $("fav").disabled = false;
};
$("tabs").onclick = (e) => { if (e.target.dataset.tab) { tab = e.target.dataset.tab; draw(); } };

async function drawOffline(text) {
  const on = offline.enabled();
  $("offline").checked = on;
  $("offline").disabled = !offline.supported;
  $("batchFav").hidden = !on;
  drawFav();
  if (typeof text === "string") $("offlineText").textContent = text;
  else if (!offline.supported) $("offlineText").textContent = "需通过 https 地址打开";
  else if (!on) $("offlineText").textContent = "电脑关机时也能浏览图片，并可收藏原图";
  else {
    const { count, mb } = await offline.usage();
    if (offline.enabled()) $("offlineText").textContent = `手机里存了 ${count} 张，${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  }
}

$("offline").onchange = async (e) => {
  const on = e.target.checked;
  if (!on && !confirm(favs.length ? `关掉会清空手机里存的图，包括 ${favs.length} 张收藏。电脑上的不动。要关吗？` : "关掉会清空手机里存的图，电脑上的不动。要关吗？")) return drawOffline();
  $("offline").disabled = true;
  try {
    if (on) {
      await offline.enable();
      await drawOffline("正在存最近的图");
      await loadShots();
    } else {
      await push.disable().catch(() => {});
      await offline.disable();
      favs = [];
      for (const k of ["favs", "recentShots"]) store.set(k, []);
      draw();
      drawOffline();
    }
  } catch { drawOffline("没打开成。去设置里看看证书的信任开关开了没有。"); }
  $("offline").disabled = !offline.supported;
  drawPush();
};

function drawPush(text) {
  $("push").checked = push.enabled();
  $("push").disabled = !push.supported || !offline.enabled();
  $("pushHint").textContent = text ?? (!offline.supported ? "需通过 https 地址打开" : !push.supported ? "需从主屏幕图标打开" : !offline.enabled() ? "需先开启“离线相册”" : push.enabled() ? "已开启，通知里不会有图片和提示词" : "画好或没出成时提醒，不会有图片和提示词");
  const want = push.want();
  $("pushMore").hidden = !push.enabled();
  for (const input of $("pushMore").querySelectorAll("input")) input.checked = input.type === "radio" ? input.value === want.mode : want[input.value];
}
$("pushMore").onchange = async ({ target }) => {
  $("pushMoreText").textContent = "";
  try { await push.choose(target.type === "radio" ? { mode: target.value } : { [target.value]: target.checked }); } catch { $("pushMoreText").textContent = "电脑没连上，连上后会自动生效"; }
  drawPush();
};
$("push").onchange = async (e) => {
  const on = e.target.checked;
  $("push").disabled = true;
  let text;
  try {
    if (on) text = await push.enable() || "开好了，刚试发了一条";
    else await push.disable();
  } catch { text = "没打开成，确认电脑开着再试一次"; }
  drawPush(text);
};

// “隐藏”和“锁定”的图标
const EYE = document.querySelector("[data-hide]").innerHTML;
const LOCK = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/></svg>';

function drawLock() {
  $("waitRow").hidden = !lock.enabled();
  $("lockWait").value = String(lock.wait());
  for (const b of document.querySelectorAll("[data-hide]")) {
    if (lock.enabled() === (b.dataset.hide === "lock")) continue;   // 图标已经对了
    b.dataset.hide = lock.enabled() ? "lock" : "";
    b.innerHTML = lock.enabled() ? LOCK : EYE;
    b.setAttribute("aria-label", lock.enabled() ? "锁定" : "隐藏");
  }
  features.describe("cover", lock.enabled() ? "有人靠近时，点右上角立即锁定；双击大图只模糊，轻点恢复" : "有人靠近时，点右上角或双击大图，立即模糊屏幕，轻点恢复");
  $("secureOnly").hidden = !isSecureContext;   // 没有 https，这几样都用不了，就不摆出来
  $("lockOn").checked = lock.enabled();
  $("lockOn").disabled = !lock.supported;
  $("lockHint").textContent = !lock.supported ? "需通过 https 地址打开" : !lock.enabled() ? "使用面容 ID 或 4 位数密码保护" : lock.hasFace() ? "已开启，使用面容 ID 或密码解锁" : "已开启，使用 4 位数密码解锁";
}
$("lockWait").onchange = (e) => lock.setWait(Number(e.target.value));
for (const b of document.querySelectorAll("[data-hide]")) b.onclick = () => lock.hideNow();
$("reloadTop").onclick = () => $("reload").click();
$("lockOn").onchange = async (e) => {
  if (e.target.checked) await lock.setup(); else lock.remove();
  drawLock();
};

/* ---------- 多选 ---------- */

let picked = new Set();
let saving = false;

function syncBatch(text) {
  const n = picked.size;
  $("picks").textContent = text ?? (n ? `已选 ${n} 张` : "点图片来选");
  $("all").textContent = n && n === $("grid").children.length ? "全不选" : "全选";
  $("all").disabled = saving;
  for (const id of ["batchSave", "batchRemove", "batchFav"]) $(id).disabled = saving || !n;
  for (const b of $("grid").children) b.setAttribute("aria-pressed", String(picked.has(b.dataset.key)));
}

function openBatch() {
  picked = new Set();
  $("grid").replaceChildren(...shots.map((s, i) => thumb(s, i, () => {
    if (saving) return;
    if (!picked.delete(shotKey(s))) picked.add(shotKey(s));
    syncBatch();
  })));
  syncBatch();
  $("batch").showModal();
  $("batch").focus();   // 别一打开就把“全选”框起来
  $("gridScroll").scrollTop = 0;
}

const pickedShots = () => shots.filter((s) => picked.has(shotKey(s)));

$("manage").onclick = openBatch;
$("batchClose").onclick = () => $("batch").close();
$("batch").onclose = () => { saving = false; };
$("all").onclick = () => {
  const names = [...$("grid").children].map((b) => b.dataset.key);
  picked = new Set(picked.size === names.length ? [] : names);
  syncBatch();
};
$("batchRemove").onclick = async () => {
  await erase(pickedShots());
  const left = new Set(shots.map(shotKey));
  for (const b of [...$("grid").children]) if (!left.has(b.dataset.key)) b.remove();
  picked = new Set([...picked].filter((k) => left.has(k)));
  syncBatch();
  if (!$("grid").children.length) $("batch").close();
};
$("batchSave").onclick = async () => {
  saving = true;
  syncBatch("");
  let text;
  try { text = await save(pickedShots(), fullUrl, syncBatch, () => !saving); }
  catch { text = "没存成，电脑没有回应。再点一次试试。"; }
  saving = false;
  syncBatch(text);
};

$("batchFav").onclick = async () => {
  saving = true;
  const text = await addFavs(pickedShots(), syncBatch);
  saving = false;
  syncBatch(text);
};

// 删完自动跳到下一张，方便连着删
$("remove").onclick = async () => {
  if (!current) return;
  const was = shotKey(current);
  await erase([current]);
  if (!current) $("viewer").close();
  else if (shotKey(current) !== was) view(current);
};
$("save").onclick = async () => {
  $("save").disabled = true;
  try { tip(await save([current], fullUrl, tip)); } catch { tip("没存成，电脑没有回应。再点一次试试。"); }
  $("save").disabled = false;
};
$("restore").onclick = () => { hidden = new Set(); saveHidden(); loadShots().catch(() => {}); };
$("close").onclick = () => $("viewer").close();
// 把页面换成别处来的提示词和设置，what 是从哪来的
function takeOver(next, what) {
  for (const k of Object.keys(undo)) { delete undo[k]; clearLabel(k); }
  rememberLora();
  p = next;
  const opened = features.need(p);
  if (opened.length) notice(`已为${what}开启：${opened.join("、")}。可在“设置”中关闭。`);
  p.ckpt = choicesHas("ckpt", p.ckpt) ? p.ckpt : $("ckpt").options[0]?.value ?? "";
  if (!choicesHas("lora", p.lora)) { if (p.source === "lora") notice(`找不到${what}用的 LoRA：${p.lora}`); p.lora = ""; }
  for (const x of p.others) x.edited = true;   // 照原来的词来，别被 txt 盖掉
  const lost = roles.check(p);
  if (lost.length) notice(`找不到这些角色的 LoRA：${lost.join("、")}`);
  // 旧图存的负面词如果还是默认值，“成人内容”开着就同样去掉 nsfw；关着时照旧图原样
  if (features.on("nsfw")) syncNegative(true);
  fill();
  checkLora();
  if (!setsOf(p.lora).some((x) => x.name === p.outfit)) p.outfit = defaultOutfit();
  fill();
  turnTo("form");
}
$("reuse").onclick = () => {
  const shot = current;
  takeOver({ ...DEFAULTS, ...upgrade(shot.params), count: 1, lock: true }, "这张图");
  $("viewer").close();
  // 修复是在成图上改的，参数里只有原来那张怎么画，所以要说清楚
  promptOf(shot).then((graph) => {
    if (graph) seed.seen(graph);
    if (!Object.values(graph ?? {}).some((n) => n.class_type === "LoadImage" && /\[output\]$/.test(n.inputs.image))) return;
    notice([$("notice").textContent, "这张图修复过，复用的是修复前的参数，出来的图不带修复。想接着改这一张，请打开它再点“修复”。"].filter(Boolean).join(" "));
  }).catch(() => {});
};
const choicesHas = (id, v) => [...$(id).options].some((o) => o.value === v);

document.addEventListener("visibilitychange", () => { if (!document.hidden) { catchUp(); push.looking(); } });
setInterval(catchUp, 5000);

/* ---------- 启动 ---------- */

async function loadModels() {
  const [ckpts, loras, n] = await Promise.all([
    api.options("CheckpointLoaderSimple", "ckpt_name"), api.options("LoraLoader", "lora_name"), api.notes(),
  ]);
  store.set("models", [ckpts, loras, n]);
  applyModels(ckpts, loras, n);
  if (!ckpts.length) notice("没有找到底模。把 .safetensors 放进电脑的 models/checkpoints 再刷新。");
}

function applyModels(ckpts, loras, n) {
  notes = n;
  p.ckpt = choices($("ckpt"), ckpts, p.ckpt);
  p.lora = choices($("lora"), loras, p.lora, "不用", (n) => roles.label(n, loras));
  loraList = loras;
  roles.check(p);
  if (!setsOf(p.lora).some((x) => x.name === p.outfit)) p.outfit = defaultOutfit();
  const note = currentNote();
  if (p.source === "lora" && note && !perLora[loraKey()]) { p.character = note.words; p.strength = note.strength ?? 0.8; }
  fill();
  checkLora();
}

lock.start();
turnTo(location.hash === "#shots" ? "shots" : "form");   // 从通知打开的直接看图
saveHidden();
fill();
drawLock();
drawOffline();
drawPush();
refreshStatus();
// 先用上次存的名单和图，连上电脑再换成新的
let loaded = false;
const lastModels = store.get("models", null);
if (lastModels) applyModels(...lastModels);
if (offline.enabled()) {
  offline.enable().catch(() => {});
  recent = store.get("recentShots", []).filter((s) => !hidden.has(shotKey(s)));
  draw(true);
}
const reconnect = connect({
  url: () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?clientId=${api.clientId}`,
  askUrl: () => `/m/api/alive?client=${api.clientId}`,
  message: onMessage,
  online(on) {
    restartStep(on);
    const first = on && !loaded;
    online = on;
    tried = true;
    sync(); refreshStatus();
    if (first) { loadModels().then(() => { loaded = true; }).catch((e) => notice(explain(e))); loadShots().catch(() => {}); }
    if (on) { catchUp(); push.checkIn().then(() => drawPush()).catch(() => {}); if (!restarting) update.connected(); }
  },
});
$("reconnect").onclick = () => { $("status").textContent = "正在重新连接"; reconnect(); };
