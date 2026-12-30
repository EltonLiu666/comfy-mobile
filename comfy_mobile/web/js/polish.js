// “优化”：让电脑上的小模型给画面补几个细节，挑好了再加进去
const $ = (id) => document.getElementById(id);
let use = {};     // 外面给的 input() 和 add(标签)
let turn = 0;     // 关掉或换一批之后，前一次的结果就不要了
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function say(text) { $("polishText").textContent = text; }

function draw(tags) {
  $("polishTags").replaceChildren(...tags.map((t) => {
    const label = document.createElement("label");
    // 显示时不带括号前的斜杠，加进去的还是原样
    label.append(Object.assign(document.createElement("input"), { type: "checkbox", checked: true, value: t }), t.replace(/\\/g, ""));
    return label;
  }));
  sync();
}
const picked = () => [...$("polishTags").querySelectorAll(":checked")].map((x) => x.value);
function sync() { $("polishUse").disabled = !picked().length; }

async function ask(input) {
  const r = await fetch("/m/api/polish", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, seed: Math.floor(Math.random() * 2 ** 31) }),
  });
  if (r.status === 404 || r.status === 405) return { state: "old" };
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function run() {
  const mine = ++turn;
  draw([]);
  $("polishAgain").disabled = true;
  say("正在想，第一次要等模型加载");
  let text = "";
  try {
    for (;;) {
      const r = await ask(use.input());
      if (mine !== turn) return;
      if (r.state === "download") {
        say(`第一次用，电脑正在下载模型：${r.mb} / ${r.total} MB。可以先关掉，下载不会停。`);
        await wait(2000);
        if (mine !== turn) return;
        continue;
      }
      if (r.state === "ok") {
        draw(r.tags);
        text = r.tags.length ? "点一下取消不想要的，再点“加进去”。" : "这次没想出合适的，换一批试试。";
      } else if (r.state === "old") text = "重启一次电脑上的 ComfyUI 才能用。";
      else if (r.state === "failed") text = "模型没下载成。确认电脑能打开 huggingface.co，再点“换一批”接着下。";
      else text = `没成功：${r.text ?? "电脑没有说明原因"}`;
      break;
    }
  } catch { text = "电脑没有回应，再点“换一批”试试。"; }
  if (mine !== turn) return;
  say(text);
  $("polishAgain").disabled = false;
}

export function start(actions) {
  use = actions;
  $("polish").onclick = () => {
    $("polisher").showModal();
    $("polisher").focus();
    run();
  };
  $("polishTags").onchange = sync;
  $("polishAgain").onclick = run;
  $("polishClose").onclick = () => $("polisher").close();
  $("polisher").addEventListener("close", () => { turn++; });
  $("polishUse").onclick = () => { use.add(picked().join(", ")); $("polisher").close(); };
}
