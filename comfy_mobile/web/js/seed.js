// 锁定种子时：下一次出图会跟以前的一模一样，就提醒一句，旁边给个“换新种子”。只提醒，不自动换
const $ = (id) => document.getElementById(id);
const KEEP = 80;     // 记住最近多少张
let use = {};        // 外面给的 store、graphs()（接下来会出的工作流，没锁就是空的）、renew()（换种子）
let drawn = [];      // 出过的 [任务编号, 指纹]，存在手机里，刷新页面也还记得

// 工作流的指纹。文件名每次都不同，但不影响画面，不算进去
function print(graph) {
  const nodes = Object.entries(graph).map(([id, n]) => {
    const { filename_prefix, ...inputs } = n.inputs;
    return [id, n.class_type, inputs];
  });
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of JSON.stringify(nodes)) {
    a = Math.imul(a ^ c.codePointAt(0), 2654435761);
    b = Math.imul(b ^ c.codePointAt(0), 1597334677);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function keep(list) { drawn = list.slice(-KEEP); use.store.set("drawn", drawn); draw(); }

// 提交了一张。没出成或者取消了，再用 forget 划掉
export const remember = (id, graph) => keep([...drawn, [id, print(graph)]]);
export const forget = (ids) => { if (drawn.some(([id]) => ids.includes(id))) keep(drawn.filter(([id]) => !ids.includes(id))); };
// 复用一张图时，图里存着它的工作流，也算出过
export const seen = (graph) => keep([...drawn, ["", print(graph)]]);

export function draw() {
  const next = use.graphs(), had = new Set(drawn.map(([, mark]) => mark));
  const same = next.filter((g) => had.has(print(g))).length;
  $("renew").hidden = !next.length;
  $("same").hidden = !same;
  $("sameText").textContent = same < next.length ? `种子锁着，其中 ${same} 张会和之前的一样` : "种子锁着，会和之前的一样";
}

export function start(actions) {
  use = actions;
  drawn = use.store.get("drawn", []);
  for (const id of ["renew", "sameRenew"]) $(id).onclick = () => use.renew();
}
