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

// 这台手机一直不变的编号，电脑靠它知道通知该发给谁
function makeDevice() {
  const fresh = Math.random().toString(36).slice(2) + Date.now().toString(36);
  try {
    const id = localStorage.getItem("device") ?? fresh;
    localStorage.setItem("device", id);
    return id;
  } catch { return ""; }
}
export const device = makeDevice();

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
// 认人用的抠图模型，修背景时用。没装或者 ComfyUI 太旧就返回空
export const cutout = () => options("LoadBackgroundRemovalModel", "bg_removal_name").then((all) => all.find((n) => /birefnet/i.test(n)) ?? all[0] ?? "").catch(() => "");
export const notes = () => json("/m/api/notes", { cache: "no-store" });
export const history = (id) => json(`/history/${id}`);

export async function loraBase(name) {
  try {
    return (await json(`/view_metadata/loras?filename=${encodeURIComponent(name)}`)).ss_base_model_version ?? "";
  } catch { return ""; }
}
// 任务编号只取前四位，通知里写的也是这个
export const shortId = (id) => `#${id.slice(0, 4).toUpperCase()}`;
// 队列里的全部任务，正在跑的在前面，后面按先后排好
export async function queue() {
  // 断线时请求可能一直挂着，给个时限，下次再问
  const q = await json("/queue", { cache: "no-store", signal: AbortSignal.timeout?.(6000) });
  const inOrder = [...q.queue_pending].sort((a, b) => a[0] - b[0]);
  return [...q.queue_running, ...inOrder].map(([, id, , extra]) =>
    ({ id, client: extra?.client_id ?? "", time: extra?.create_time, ...extra?.mobile_task }));
}
// task 是任务列表和通知里用的 { title, detail, name, label }，不会写进图片
export async function submit(prompt, params, task) {
  const r = await json("/prompt", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, client_id: clientId, extra_data: { preview_method: "none", mobile_task: { ...task, device }, extra_pnginfo: { mobile: params } } }),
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
