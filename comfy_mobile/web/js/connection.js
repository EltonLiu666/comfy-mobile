// 跟电脑保持连接。手机锁屏、换 Wi-Fi、电脑重启之后，尽快发现断了，尽快连回来
const CONNECT = [3000, 5000, 8000];        // 一次连接最多等多久，等不到就换一条重来，一次比一次等得久
const RETRY = [300, 700, 1500, 2000];      // 失败后隔多久再试
const QUIET = 8000;                        // 这么久没收到消息，就问一声还在不在
const ANSWER = 2500;                       // 问了之后最多等多久
const GRACE = 1200;                        // 这么短时间内就连回来的，不用告诉用户

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// url 和 askUrl 是两个地址：一条一直开着收消息，一个用来问“还在不在”
export function connect({ url, askUrl, message, online }) {
  let ws = null, tries = 0, woke = 0;
  let heard = 0;          // 上次收到消息的时间
  let shown = null;       // 现在告诉用户的是连着还是断开，null 是还没说过
  let asking = null;      // 正在问的那一次，可以取消
  let connectTimer, retryTimer, graceTimer = 0;

  const isOpen = () => ws?.readyState === WebSocket.OPEN;

  function show(on) {
    if (on) {
      clearTimeout(graceTimer);
      graceTimer = 0;
      shown = true;
      online(true);
    } else if (shown === null) {
      shown = false;
      online(false);
    } else if (shown && !graceTimer) {
      graceTimer = setTimeout(() => { graceTimer = 0; shown = false; online(false); }, GRACE);
    }
  }

  // 扔掉旧连接。先不听它的了，免得它晚点才断，又把状态改回去
  function drop() {
    clearTimeout(connectTimer);
    clearTimeout(retryTimer);
    if (!ws) return;
    ws.onopen = ws.onclose = ws.onmessage = null;
    ws.close();
    ws = null;
  }

  function open() {
    drop();
    ws = new WebSocket(url());
    connectTimer = setTimeout(failed, CONNECT[Math.min(Math.max(tries - 1, 0), CONNECT.length - 1)]);
    ws.onopen = () => {
      clearTimeout(connectTimer);
      tries = 0;
      heard = Date.now();
      show(true);
    };
    ws.onclose = failed;
    ws.onmessage = ({ data }) => {
      heard = Date.now();
      if (typeof data !== "string") return;
      const m = JSON.parse(data);
      if (m.type !== "mobile_alive") message(m);
    };
  }

  function failed() {
    drop();
    show(false);
    retryTimer = setTimeout(open, RETRY[Math.min(tries++, RETRY.length - 1)]);
  }

  function again() {
    tries = 0;
    show(false);
    open();
  }

  // 请电脑从这条连接回一句话。光看 readyState 不准：手机锁屏后连接早没了，浏览器可能还说开着；
  // ComfyUI 清理旧连接时，也会把同一台手机的新连接一起忘掉，看着连上了，其实收不到进度
  async function check(asleep) {
    asking?.abort();   // 睡着之前问的那次不算数了
    const mine = ws, asked = Date.now(), stop = asking = new AbortController();
    const timer = setTimeout(() => stop.abort(), ANSWER);
    let answer = null;
    try { answer = await fetch(askUrl(), { cache: "no-store", signal: stop.signal }); } catch { /* 问都问不到，当作断了 */ }
    clearTimeout(timer);
    // 回话走的是另一条路，可能晚一点点到
    for (let i = 0; i < 20 && answer?.ok && heard < asked && asking === stop; i++) await wait(50);
    if (asking !== stop) return;   // 又问了一次，听新的
    asking = null;
    if (ws !== mine) return;       // 问的时候已经换了新连接
    if (!answer) return again();
    // 电脑上的扩展比较旧，不会回话：刚睡醒的话直接换一条，平时就当作还在
    if (answer.ok ? heard < asked : asleep) return again();
    heard = Date.now();
  }

  // 页面回到眼前、网络恢复。好几个事件会一起到，只算一次
  function wake() {
    if (Date.now() - woke < 500) return;
    woke = Date.now();
    if (isOpen()) check(true); else again();
  }

  addEventListener("online", wake);
  addEventListener("pageshow", (e) => { if (e.persisted) wake(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
  setInterval(() => { if (!document.hidden && isOpen() && !asking && Date.now() - heard > QUIET) check(false); }, 2000);
  open();
  return again;
}
