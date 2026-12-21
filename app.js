// 页面逻辑：显示、按钮、弹窗
import { BY_ID } from "./cards.js";
import { createStore } from "./store.js";
import * as G from "./game.js";
import { RULES_HTML } from "./rules.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const params = new URLSearchParams(location.search);
const MOCK = params.has("mock");
// 测试模式下每个标签页算一个人；正式模式下每个浏览器记住自己是谁
const idStore = MOCK ? sessionStorage : localStorage;
let pid = idStore.getItem("mj_pid");
if (!pid) { pid = Math.random().toString(36).slice(2, 10); idStore.setItem("mj_pid", pid); }

let store, code = null, room = null, lastDiceN = null, unsub = null;

// ---------- 小工具 ----------
function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2600);
}

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("mj_theme", t);
  $("themeBtn").textContent = t === "dark" ? "浅色" : "深色";
}

function shareLink() {
  const u = new URL(location.href);
  u.search = "";
  u.searchParams.set("room", code);
  if (MOCK) u.searchParams.set("mock", "1");
  return u.toString();
}

function genCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // 去掉容易看错的 I 和 O
  return Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join("");
}

// 所有改动都走这里：在最新数据上算一遍，算失败就提示
async function act(fn) {
  let err = null;
  try {
    await store.transact(code, r => {
      err = null;
      G.normalize(r);
      const res = fn(r);
      if (res !== true) { err = res; return false; }
      return true;
    });
  } catch (e) {
    console.error(e);
    err = "网络好像断了，再试一次";
  }
  if (err) toast(err);
}

// ---------- 首页 ----------
function showHome(msg = "") {
  $("home").hidden = false;
  $("game").hidden = true;
  $("roomBadge").hidden = true;
  $("homeMsg").textContent = msg;
  $("nameInput").value = localStorage.getItem("mj_name") || "";
  if (params.get("room")) $("codeInput").value = params.get("room").toUpperCase();
}

function readName() {
  const name = $("nameInput").value.trim();
  if (!name) { $("homeMsg").textContent = "先写一下你的名字"; $("nameInput").focus(); return null; }
  localStorage.setItem("mj_name", name);
  return name;
}

async function createRoom() {
  const name = readName();
  if (!name) return;
  $("createBtn").disabled = true;
  try {
    let c;
    do { c = genCode(); } while (await store.exists(c));
    await store.create(c, G.newRoom(pid, name));
    enterRoom(c);
  } catch (e) {
    console.error(e);
    $("homeMsg").textContent = "建房间没成功，检查一下网络";
  }
  $("createBtn").disabled = false;
}

async function joinRoom() {
  const name = readName();
  if (!name) return;
  const c = $("codeInput").value.trim().toUpperCase();
  if (c.length !== 4) { $("homeMsg").textContent = "房间码是 4 个字母"; return; }
  $("joinBtn").disabled = true;
  try {
    const existing = await store.get(c);
    if (!existing) { $("homeMsg").textContent = "没找到这个房间，检查一下房间码"; return; }
    // 换了浏览器或手机再进来：名字一样就回到原来的座位，不再多出一个人
    const same = Object.entries(existing.players || {}).find(([k, v]) => k !== pid && v.name === name);
    if (same && !(existing.players || {})[pid]) {
      pid = same[0];
      idStore.setItem("mj_pid", pid);
      toast(`回到了 ${name} 原来的座位`);
    }
    let err = null;
    await store.transact(c, r => {
      err = null;
      G.normalize(r);
      const res = G.join(r, pid, name);
      if (res !== true) { err = res; return false; }
      return true;
    });
    if (err) { $("homeMsg").textContent = err; return; }
    enterRoom(c);
  } catch (e) {
    console.error(e);
    $("homeMsg").textContent = "加入没成功，检查一下网络";
  } finally {
    $("joinBtn").disabled = false;
  }
}

function enterRoom(c) {
  code = c;
  history.replaceState(null, "", shareLink());
  $("home").hidden = true;
  $("game").hidden = false;
  $("roomBadge").hidden = false;
  $("roomCode").textContent = c;
  $("lobbyCode").textContent = c;
  store.markOnline(c, pid);
  if (typeof unsub === "function") unsub();
  unsub = store.subscribe(c, data => {
    if (!data) { showHome("这个房间不存在了"); return; }
    room = G.normalize(data);
    if (!room.players[pid]) { showHome("你还没加入这个房间，写上名字点「加入房间」"); return; }
    render();
  });
}

// ---------- 画牌 ----------
function cardHTML(id, { mini = false, big = false, attrs = "" } = {}) {
  const c = BY_ID[id];
  if (!c) return "";
  const cls = ["card", "t-" + c.type, mini ? "mini" : "", big ? "big" : ""].join(" ");
  const tag = big ? "div" : "button";
  return `<${tag} class="${cls}" ${attrs}>
    ${c.value ? `<span class="val">${esc(c.value)}</span>` : ""}
    <span class="type">${esc(c.type)}</span>
    <span class="name">${esc(c.name)}</span>
    <span class="eff">${esc(c.effect)}</span>
    ${big && c.bad ? `<span class="bad">打输了：${esc(c.bad)}</span>` : ""}
    ${big ? `<span class="deck">${esc(c.deck)} · ${c.id} 号</span>` : ""}
  </${tag}>`;
}

const zoneAttr = (id, zone) => `data-card="${id}" data-zone="${zone}"`;

function levelHTML(p) {
  const lv = room.players[p].level || 1;
  return `<div class="level">
    <button data-level="${p}" data-d="-1" aria-label="降一级">−</button>
    <b>${lv} 级</b>
    <button data-level="${p}" data-d="1" aria-label="升一级">+</button>
  </div>`;
}

function frontHTML(p) {
  const f = room.fronts[p];
  return f.length
    ? f.map(id => cardHTML(id, { mini: true, attrs: zoneAttr(id, "front:" + p) })).join("")
    : `<span class="empty">还没有装备、专业和身份</span>`;
}

// ---------- 主画面 ----------
function render() {
  const started = room.started;
  // 第一次进游戏自动弹一次规则
  if (!localStorage.getItem("mj_seen_rules") && $("modal").hidden) {
    localStorage.setItem("mj_seen_rules", "1");
    showRules();
  }
  $("lobby").hidden = started;
  $("board").hidden = !started;

  // 胜利横幅
  const winners = room.order.filter(p => room.players[p].level >= 10);
  $("winBanner").hidden = !winners.length;
  if (winners.length) $("winBanner").textContent = `${winners.map(p => room.players[p].name).join("、")} 升到 10 级，赢了！`;

  if (!started) {
    $("lobbyList").innerHTML = room.order.map(p =>
      `<li><i class="online ${room.players[p].online ? "on" : ""}"></i>${esc(room.players[p].name)}${p === pid ? "（你）" : ""}</li>`
    ).join("") + (room.order.length < G.MAX_PLAYERS ? `<li class="muted">还可以进 ${G.MAX_PLAYERS - room.order.length} 个人</li>` : "");
    return;
  }

  // 其他玩家
  $("others").innerHTML = room.order.filter(p => p !== pid).map(p => {
    const pl = room.players[p];
    return `<div class="panel player">
      <div class="player-head">
        <i class="online ${pl.online ? "on" : ""}" title="${pl.online ? "在线" : "不在线"}"></i>
        <span class="player-name">${esc(pl.name)}</span>
        <span class="hand-count">手牌 ${room.hands[p].length} 张</span>
        ${pl.online ? "" : `<button class="btn small ghost" data-kick="${p}">移出房间</button>`}
        ${levelHTML(p)}
      </div>
      <div class="bar"><i style="width:${(pl.level || 1) * 10}%"></i></div>
      <div class="zone-label"><i class="dot blue"></i>面前的牌</div>
      <div class="row">${frontHTML(p)}</div>
    </div>`;
  }).join("") || `<div class="panel player muted">还没有别人进来，把房间码 ${code} 发给朋友吧</div>`;

  // 牌堆
  for (const kind of Object.keys(G.KINDS)) {
    const deck = room.decks[kind], dis = room.discards[kind];
    const top = dis[dis.length - 1];
    document.querySelector(`.pile-group[data-kind="${kind}"]`).innerHTML = `
      <div class="pile">
        <div class="back ${kind} ${deck.length > 1 ? "stacked" : ""}">
          <span class="count">${deck.length}</span><span class="kind">${G.KINDS[kind]}</span>
        </div>
        <div class="btns">
          <button class="btn small" data-draw="${kind}" data-open="1">明抽</button>
          <button class="btn small" data-draw="${kind}" data-open="0">暗抽</button>
          <button class="btn small ghost" data-peek="${kind}">偷看堆顶</button>
        </div>
      </div>
      <div class="pile">
        ${top ? cardHTML(top, { attrs: `data-discards="${kind}"` }) : `<div class="slot">${G.KINDS[kind]}<br>弃牌堆</div>`}
        <div class="label">弃牌堆 ${dis.length} 张</div>
        ${dis.length ? `<button class="btn small ghost" data-reshuffle="${kind}">洗回牌堆</button>` : ""}
      </div>`;
  }

  // 骰子
  const d = room.dice;
  if (d && lastDiceN !== null && d.n !== lastDiceN) {
    const el = $("dice");
    el.classList.remove("rolling"); void el.offsetWidth; el.classList.add("rolling");
    $("diceVal").textContent = "?";
    setTimeout(() => ($("diceVal").textContent = d.v), 450);
  } else {
    $("diceVal").textContent = d ? d.v : "?";
  }
  lastDiceN = d ? d.n : 0;
  $("diceBy").textContent = d ? `${room.players[d.by]?.name || "某人"} 掷的` : "点一下掷骰子";

  // 公共桌面
  $("tableArea").innerHTML = room.table.length
    ? room.table.map(t => `<div class="table-item">${cardHTML(t.c, { attrs: zoneAttr(t.c, "table") })}<span class="by">${esc(room.players[t.by]?.name || "")}</span></div>`).join("")
    : `<span class="empty">明抽和打出来的牌会出现在这里，所有人都看得到</span>`;

  // 我自己
  const me = room.players[pid], hand = room.hands[pid];
  $("mine").innerHTML = `
    <div class="mine-head">
      <h3><i class="dot green"></i>${esc(me.name)}（你）</h3>
      ${levelHTML(pid)}
    </div>
    <div class="bar"><i style="width:${(me.level || 1) * 10}%"></i></div>
    <div class="zone-label"><i class="dot blue"></i>我面前的牌（大家都看得到）</div>
    <div class="row">${frontHTML(pid)}</div>
    <div class="zone-label"><i class="dot purple"></i>我的手牌 ${hand.length} 张（只有你看得到）
      ${hand.length > 5 ? `<span class="hand-warn">超过 5 张了，回合结束时多的要给等级最低的人</span>` : ""}
    </div>
    <div class="hand-row">${hand.length ? hand.map(id => cardHTML(id, { attrs: zoneAttr(id, "hand:" + pid) })).join("") : `<span class="empty">没有手牌</span>`}</div>`;

  // 记录（新的在上面）
  $("log").innerHTML = room.log.slice().reverse().map(l => {
    const t = new Date(l.t);
    const hm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
    return `<li><time>${hm}</time>${esc(l.s)}</li>`;
  }).join("");

  refreshModal();
}

// ---------- 弹窗 ----------
let modalState = null; // 记住当前弹窗在看哪张牌，数据变了就重新检查

function openModal(html, state = null) {
  modalState = state;
  $("modalBody").innerHTML = html;
  $("modal").hidden = false;
}
function closeModal() { $("modal").hidden = true; modalState = null; $("modal").querySelector(".modal-box").classList.remove("wide-box"); }

// 别人动了这张牌（比如被拿走了），就关掉弹窗
function refreshModal() {
  if (!modalState || $("modal").hidden) return;
  const { id, zone } = modalState;
  if (zone && !stillThere(id, zone)) closeModal();
}

function stillThere(id, zone) {
  const [z, p] = zone.split(":");
  if (z === "hand") return room.hands[p]?.includes(id);
  if (z === "front") return room.fronts[p]?.includes(id);
  if (z === "table") return room.table.some(t => t.c === id);
  if (z === "discard") return room.discards[G.kindOf(id)].includes(id);
  return true;
}

function openCard(id, zone) {
  const [z, owner] = zone.split(":");
  const others = room.order.filter(p => p !== pid);
  const btn = (label, to, cls = "") => `<button class="btn ${cls}" data-move="${to}">${label}</button>`;
  const giveRow = others.length
    ? `<div class="note">给别人（进对方手牌）</div><div class="give-row">${others.map(p => btn(esc(room.players[p].name), "hand:" + p)).join("")}</div>`
    : "";
  let actions = "";
  if (z === "hand" && owner === pid) {
    actions = btn("打到桌面", "table", "primary") + btn("放到我面前（装备 / 专业 / 身份）", "front:" + pid) + btn("弃掉", "discard") + giveRow;
  } else if (z === "front" && owner === pid) {
    actions = btn("收回手牌", "hand:" + pid) + btn("打到桌面", "table") + btn("弃掉", "discard") + giveRow;
  } else if (z === "front") {
    actions = `<div class="note">这是 ${esc(room.players[owner].name)} 面前的牌，只有 ta 自己能动</div>`;
  } else if (z === "table") {
    actions = btn("收进我的手牌", "hand:" + pid, "primary") + btn("放到我面前", "front:" + pid) + btn("放进弃牌堆", "discard");
  } else if (z === "discard") {
    actions = btn("拿回我的手牌", "hand:" + pid);
  }
  openModal(`${cardHTML(id, { big: true })}<div class="actions">${actions}</div>`, { id, zone });
}

function openDiscards(kind) {
  const dis = room.discards[kind].slice().reverse();
  openModal(`<h2>${G.KINDS[kind]}弃牌堆（${dis.length} 张，最上面的在前）</h2>
    <div class="list-cards">${dis.map(id => cardHTML(id, { mini: true, attrs: zoneAttr(id, "discard") })).join("")}</div>`);
}

function confirmBox(text, okLabel, onOk) {
  openModal(`<h2>${text}</h2><div class="actions">
    <button class="btn primary" data-ok>${okLabel}</button>
    <button class="btn" data-close>算了</button></div>`, { onOk });
}

// ---------- 点击 ----------
document.addEventListener("click", e => {
  const el = e.target.closest("button, [data-close]");
  if (!el) return;
  const ds = el.dataset;

  if ("close" in ds) return closeModal();
  if ("ok" in ds) { const f = modalState?.onOk; closeModal(); return f && f(); }

  if (ds.move && modalState) {
    const { id, zone } = modalState;
    closeModal();
    return act(r => G.move(r, pid, id, zone, ds.move));
  }
  if (ds.card) {
    // 在弃牌堆列表里点牌：换成这张牌的弹窗
    return openCard(Number(ds.card), ds.zone);
  }
  if (ds.discards) return openDiscards(ds.discards);
  if (ds.kick) {
    const name = room.players[ds.kick]?.name || "";
    return confirmBox(`把「${esc(name)}」这个座位移出房间？ta 的手牌和面前的牌都会进弃牌堆。如果 ta 只是暂时掉线，不要移出。`, "移出房间", () => act(r => G.removePlayer(r, pid, ds.kick)));
  }
  if (ds.draw) return act(r => G.draw(r, pid, ds.draw, ds.open === "1"));
  if (ds.reshuffle) return act(r => G.shuffleDiscardBack(r, pid, ds.reshuffle));
  if (ds.level) return act(r => G.setLevel(r, pid, ds.level, Number(ds.d)));
  if (ds.peek) {
    const kind = ds.peek;
    const top = room.decks[kind][room.decks[kind].length - 1];
    if (!top) return toast("牌堆是空的");
    act(r => { G.log(r, `${G.nameOf(r, pid)} 偷看了${G.KINDS[kind]}堆最上面的一张`); return true; });
    return openModal(`<h2>${G.KINDS[kind]}堆最上面的一张（只有你看得到）</h2>${cardHTML(top, { big: true })}
      <div class="actions"><button class="btn" data-close>看完了，放回去</button></div>`);
  }
});

function showRules() { openModal(RULES_HTML); $("modal").querySelector(".modal-box").classList.add("wide-box"); }
$("rulesBtn").onclick = showRules;
$("homeRules").onclick = showRules;
$("dice").onclick = () => act(r => G.rollDice(r, pid));
$("clearTable").onclick = () => {
  if (!room.table.length) return toast("桌面已经是空的");
  confirmBox("把桌面上的牌都放进弃牌堆？", "清空桌面", () => act(r => G.clearTable(r, pid)));
};
$("restartBtn").onclick = () => confirmBox("重新开一局？所有人的牌和等级都会重置。", "开新局", () => act(r => { G.startGame(r, pid); return true; }));
$("startBtn").onclick = () => act(r => { G.startGame(r, pid); return true; });
$("createBtn").onclick = createRoom;
$("joinBtn").onclick = joinRoom;
$("codeInput").addEventListener("keydown", e => { if (e.key === "Enter") joinRoom(); });
$("copyLink").onclick = async () => {
  try { await navigator.clipboard.writeText(shareLink()); toast("链接复制好了，发给朋友就行"); }
  catch { toast("复制不了，手动复制地址栏的链接吧"); }
};
$("themeBtn").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); });

// ---------- 启动 ----------
(async function boot() {
  setTheme(document.documentElement.dataset.theme);
  try {
    store = await createStore();
  } catch (e) {
    console.error(e);
    showHome("连不上服务器，刷新一下试试");
    return;
  }
  const c = (params.get("room") || "").toUpperCase();
  if (c) {
    // 带着房间码打开：如果之前进过这个房间，直接回到座位
    try {
      const r = await store.get(c);
      if (r && r.players && r.players[pid]) return enterRoom(c);
    } catch (e) { console.error(e); }
  }
  showHome();
})();
