// 打开时要解锁：面容 ID，备用 4 位数密码。
// 这只挡住随手点开的人，不是加密。
const $ = (id) => document.getElementById(id);
const root = document.documentElement;
// 切出去多久要重新解锁，毫秒；0 是一切出去就锁
export const wait = () => { try { return Number(localStorage.getItem("lockWait")) || 0; } catch { return 0; } };
export const setWait = (ms) => localStorage.setItem("lockWait", String(ms));

export const supported = isSecureContext && Boolean(crypto.subtle);
const read = () => { try { return JSON.parse(localStorage.getItem("lock")); } catch { return null; } };
const write = (v) => localStorage.setItem("lock", JSON.stringify(v));
export const enabled = () => Boolean(read());

const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

async function hash(code, salt) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveBits"]);
  return toB64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 200_000 }, k, 256));
}

// 用 IP 打开时系统不给用面容 ID，要用 电脑名.local 这样的名字
async function faceReady() {
  if (/^[\d.]+$|:/.test(location.hostname) || !window.PublicKeyCredential) return false;
  return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
}

async function addFace() {
  const made = await navigator.credentials.create({ publicKey: {
    challenge: random(32),
    rp: { name: "出图" },
    user: { id: random(16), name: "出图", displayName: "出图" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
    timeout: 60_000,
  } });
  return toB64(made.rawId);
}

let asking = false;
async function askFace() {
  const face = read()?.face;
  if (!face || asking) return;
  asking = true;
  try {
    await navigator.credentials.get({ publicKey: {
      challenge: random(32), userVerification: "required", timeout: 60_000,
      allowCredentials: [{ type: "public-key", id: fromB64(face), transports: ["internal"] }],
    } });
    open();
  } catch { say("没认出来。再点一次，或者输密码。"); }
  asking = false;
}

/* ---------- 解锁界面 ---------- */

let mode = "";          // "unlock" 解锁，"set" 设密码，"again" 再输一遍，"face" 问要不要加面容 ID
let first = "";
let finished = null;    // 设置结束后告诉外面开成了没有
let misses = 0;

function say(text) { $("lockText").textContent = text; }

function screen(next, text) {
  mode = next;
  $("lockTitle").textContent = { unlock: "已锁定", set: "设一个 4 位数密码", again: "再输一遍", face: "密码设好了" }[next];
  $("code").hidden = $("pad").hidden = next === "face";
  $("code").value = "";
  $("faceGo").hidden = !(next === "face" || (next === "unlock" && read()?.face));
  $("faceGo").textContent = next === "face" ? "加上面容 ID" : "用面容 ID 解锁";
  $("lockSkip").hidden = next === "unlock";
  $("lockSkip").textContent = next === "face" ? "只用密码" : "取消";
  say(text ?? "");
  if (!$("gate").open) $("gate").showModal();
}

function open() {
  misses = 0;
  mode = "";
  document.documentElement.classList.remove("locked");
  if ($("gate").open) $("gate").close();
}

// 糊住但不上锁，点一下就回来
const veil = (on) => root.classList.toggle("veil", on);

// 最上面那个按钮：开了锁就锁上，没开就先糊住
export function hideNow() {
  if (enabled()) return lock();
  coverNow();
}

// 只糊住，不上锁。刚糊上的半秒里不理会点击，免得着急连点又给点开了
let coveredAt = 0;
export function coverNow() {
  coveredAt = Date.now();
  root.classList.add("covered");
  if (!$("cover").open) $("cover").showModal();
}

function lock() {
  document.documentElement.classList.add("locked");
  // 重新弹一次，保证盖在大图和多选上面
  if ($("gate").open) $("gate").close();
  screen("unlock", "输入 4 位数密码");
}

function padOff(off) {
  $("code").disabled = off;
  for (const b of $("pad").querySelectorAll("button")) b.disabled = off;
}

// 网页不能自己弹出系统键盘，所以画一个
function press(e) {
  const b = e.target.closest("button");
  if (b) put(b.id === "back" ? "" : b.textContent);
}

// 输一位数字，空的就是删一位
function put(digit) {
  const code = $("code");
  if (!digit) code.value = code.value.slice(0, -1);
  else if (code.value.length < 4) { code.value += digit; entered(); }
}

// 电脑上的键盘。整个解锁页都听着，不用先点密码框。开着中文输入法、或者小键盘的 NumLock 没开时，key 不是数字，就看按的是哪个键
function typed(e) {
  if (!$("gate").open || $("code").hidden || $("code").disabled || e.ctrlKey || e.metaKey || e.altKey) return;
  const byCode = /^(Process|[０-９])$/.test(e.key) ? /^(?:Digit|Numpad)(\d)$/ : /^Numpad(\d)$/;
  const digit = /^\d$/.test(e.key) ? e.key : e.code.match(byCode)?.[1];
  if (!digit && e.key !== "Backspace") return;
  e.preventDefault();
  if (!digit || !e.repeat) put(digit);
}

async function entered() {
  const code = $("code").value;
  if (code.length < 4) return;
  if (mode === "set") { first = code; return screen("again"); }
  if (mode === "again") {
    if (code !== first) return screen("set", "两次不一样，重新设一个。");
    const salt = random(16);
    write({ salt: toB64(salt), hash: await hash(code, salt), face: null });
    if (await faceReady()) return screen("face", "以后打开时可以输密码，也可以点按钮刷脸。");
    return settle(true);
  }
  if (mode !== "unlock") return;
  const saved = read();
  if (!saved) return open();
  if (await hash(code, fromB64(saved.salt)) === saved.hash) return open();
  misses++;
  $("code").value = "";
  if (misses < 5) return say("密码不对。");
  padOff(true);
  say("错太多次了，等 30 秒。");
  setTimeout(() => { misses = 0; padOff(false); say("可以再试了。"); }, 30_000);
}

function settle(on) {
  open();
  finished?.(on);
  finished = null;
}

// 返回最后有没有开成
export function setup() {
  screen("set");
  $("code").focus();
  return new Promise((r) => { finished = r; });
}
export const remove = () => localStorage.removeItem("lock");
export const hasFace = () => Boolean(read()?.face);

export function start() {
  document.addEventListener("keydown", typed);
  $("pad").addEventListener("click", press);
  $("gate").addEventListener("cancel", (e) => e.preventDefault());
  $("gate").addEventListener("close", () => { if (mode === "unlock" && !$("gate").open) $("gate").showModal(); });
  $("lockSkip").onclick = () => settle(mode === "face");
  $("faceGo").onclick = async () => {
    if (mode === "unlock") return askFace();
    $("faceGo").disabled = true;
    try {
      write({ ...read(), face: await addFace() });
      settle(true);
    } catch (e) {
      say(e.name === "NotAllowedError" ? "没加上。再点一次，或者先只用密码。" : "这台手机不让这个网页用面容 ID，点“只用密码”。");
    }
    $("faceGo").disabled = false;
  };

  let left = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      veil(true);
      if (!enabled() || mode) return;
      left = Date.now();
      if (!wait()) lock();
      return;
    }
    if (enabled() && !mode && Date.now() - left > wait()) lock();
    veil(false);
  });
  // 上划看后台时，网页会先失去焦点，这时就糊住，缩略图里才看不清
  addEventListener("blur", () => {
    veil(true);
    // 有时回来了却没收到通知，自己隔一会儿看一眼，别一直糊着
    const t = setInterval(() => {
      if (!root.classList.contains("veil")) clearInterval(t);
      else if (!document.hidden && document.hasFocus()) { veil(false); clearInterval(t); }
    }, 500);
  });
  addEventListener("focus", () => veil(false));
  addEventListener("pagehide", () => veil(true));
  addEventListener("pageshow", () => veil(false));
  addEventListener("pointerdown", () => veil(false), true);
  $("cover").addEventListener("close", () => root.classList.remove("covered"));
  $("coverOff").onclick = () => { if (Date.now() - coveredAt > 500) $("cover").close(); };

  // 面容 ID 不自己弹，点了按钮才弹
  if (enabled()) lock();
}
