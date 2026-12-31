// 跟 ComfyUI 说话的部分

// http 地址下手机浏览器没有 crypto.randomUUID，所以自己拼一个
// 存在这个标签页里，网页被手机重新加载后还能接着收进度
function makeId() {
  const fresh = "mobile-" + Date.now().toString(36) + Math.random().toString(36).slice(2);
  try {
    const id = sessionStorage.getItem("clientId") ?? fresh;
    sessionStorage.setItem("clientId", id);
    return id;
  } catch { return fresh; }
}
export const clientId = makeId();

async function json(path, options) {
  const r = await fetch(path, options);
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { body: await r.json().catch(() => null) });
  return r.json();
}
const post = (path, body) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export async function options(node, input) {
  const info = (await json(`/object_info/${node}`))[node].input.required[input];
  return Array.isArray(info[0]) ? info[0] : info[1]?.options ?? [];
}
export const images = () => json("/m/api/images", { cache: "no-store" });
export const notes = () => json("/m/api/notes", { cache: "no-store" });
export const history = (id) => json(`/history/${id}`);

export async function loraBase(name) {
  try {
    return (await json(`/view_metadata/loras?filename=${encodeURIComponent(name)}`)).ss_base_model_version ?? "";
  } catch { return ""; }
}
export async function queueIds() {
  const q = await json("/queue");
  return [...q.queue_running, ...q.queue_pending].map((x) => x[1]);
}
// 队列里的全部任务，正在跑的在前面，后面按先后排好
export async function queue() {
  const q = await json("/queue", { cache: "no-store" });
  const inOrder = [...q.queue_pending].sort((a, b) => a[0] - b[0]);
  return [...q.queue_running, ...inOrder].map(([, id, , extra]) =>
    ({ id, client: extra?.client_id ?? "", time: extra?.create_time, ...extra?.mobile_task }));
}
// task 是任务列表里显示的 { title, detail }，不会写进图片
export async function submit(prompt, params, task) {
  const r = await json("/prompt", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, client_id: clientId, extra_data: { preview_method: "none", mobile_task: task, extra_pnginfo: { mobile: params } } }),
  });
  return r.prompt_id;
}
// 只停这几个任务，别的不碰
export async function cancel(ids) {
  const must = (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); };
  must(await post("/queue", { delete: ids }));   // 先删还在排队的
  // 再停正在跑的。旧版 ComfyUI 的 /interrupt 不认 prompt_id，会见谁停谁，所以先确认跑着的是自己的
  const running = (await json("/queue")).queue_running.map((x) => x[1]);
  for (const prompt_id of running.filter((id) => ids.includes(id))) must(await post("/interrupt", { prompt_id }));
}
export async function free() {
  const r = await post("/free", { unload_models: true, free_memory: true });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}
// 返回 false 说明电脑上还是旧的启动脚本，要先手动重启一次
export async function restart() {
  const r = await post("/m/api/restart", {});
  if (r.status === 404 || r.status === 405) return false;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).ok;
}
// 把电脑上的原图放进回收站，返回删掉的和没删成的名字
export async function remove(shots) {
  const r = await post("/m/api/remove", { shots: shots.map((s) => ({ name: s.name, seed: s.params?.seed })) });
  if (r.status === 404 || r.status === 405) throw new Error("old");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
// 带上种子当版本号：电脑清空文件夹后文件名会重复，不能拿旧图顶替
export const version = (shot) => shot.params?.seed ?? 0;
export const imageUrl = (shot, small) =>
  `/view?type=output&subfolder=mobile&filename=${encodeURIComponent(shot.name)}&v=${version(shot)}${small ? "&preview=webp;80" : ""}`;

export const thumbUrl = (shot) => `/m/api/thumb?name=${encodeURIComponent(shot.name)}&v=${version(shot)}`;

// 断线自动重连，手机锁屏回来也能接上
export function connect({ message, online }) {
  let ws, timer;
  const open = () => {
    clearTimeout(timer);
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?clientId=${clientId}`);
    ws.onopen = () => online(true);
    ws.onclose = () => { online(false); timer = setTimeout(open, 2000); };
    ws.onmessage = ({ data }) => {
      if (typeof data === "string") message(JSON.parse(data));
    };
  };
  open();
  // 从后台回来时马上重连，不等那 2 秒
  return () => { if (ws.readyState === WebSocket.CLOSED) open(); };
}
