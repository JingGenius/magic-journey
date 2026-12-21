// 页面逻辑：显示、按钮、弹窗
import { BY_ID } from "./cards.js";
import { createStore } from "./store.js";
import * as G from "./game.js";
import { RULES_HTML } from "./rules.js";
import { calcFight } from "./fight.js";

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
  $("logDrawer").hidden = true;
  $("logBtn").hidden = true;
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
  if (localStorage.getItem("mj_log_open") && innerWidth > 1300) $("logDrawer").hidden = false;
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

function frontHTML(p, emptyText = "还没有装备、专业和身份") {
  const f = room.fronts[p];
  return f.length
    ? f.map(id => cardHTML(id, { mini: true, attrs: zoneAttr(id, "front:" + p) })).join("")
    : `<span class="empty">${emptyText}</span>`;
}

const initial = name => esc(Array.from(String(name || "?").trim())[0] || "?");

// 左右两边的朋友
function seatHTML(p) {
  if (!p) return `<span>空座位<br>等朋友加入</span>`;
  const pl = room.players[p];
  const n = room.hands[p].length;
  return `
    ${G.currentTurn(room) === p ? `<span class="turn-tag">出牌中</span>` : ""}
    <div class="avatar">${initial(pl.name)}<i class="online ${pl.online ? "on" : ""}" title="${pl.online ? "在线" : "不在线"}"></i></div>
    <div class="player-name">${esc(pl.name)}</div>
    ${levelHTML(p)}
    <div class="bar"><i style="width:${(pl.level || 1) * 10}%"></i></div>
    <div class="backs" title="手牌 ${n} 张">${"<i></i>".repeat(Math.min(n, 8))}<span>${n} 张</span></div>
    <div class="zone-label"><i class="dot blue"></i>面前</div>
    <div class="front-col">${frontHTML(p, "还没有")}</div>
    ${pl.online ? "" : `<button class="btn small ghost kick" data-kick="${p}">移出房间</button>`}`;
}

function logLine(l) {
  const t = new Date(l.t);
  const hm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
  return `<li><time>${hm}</time>${esc(l.s)}</li>`;
}

let lastLogT = null;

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
  $("logBtn").hidden = false;

  // 胜利横幅
  const winners = room.order.filter(p => room.players[p].level >= 10);
  $("winBanner").hidden = !winners.length;
  if (winners.length) $("winBanner").textContent = `${winners.map(p => room.players[p].name).join("、")} 升到 10 级，赢了！`;

  // 记录（新的在上面）
  $("log").innerHTML = room.log.slice().reverse().map(logLine).join("");

  if (!started) {
    $("lobbyList").innerHTML = room.order.map(p =>
      `<li><i class="online ${room.players[p].online ? "on" : ""}"></i>${esc(room.players[p].name)}${p === pid ? "（你）" : ""}</li>`
    ).join("") + (room.order.length < G.MAX_PLAYERS ? `<li class="muted">还可以进 ${G.MAX_PLAYERS - room.order.length} 个人</li>` : "");
    return;
  }

  // 座位：按出牌顺序，我的下一个人坐右边，再下一个坐左边
  const i = room.order.indexOf(pid);
  const others = [1, 2].map(k => room.order[(i + k) % room.order.length]).filter(p => p && p !== pid);
  const right = others[0], left = others[1];
  const turn = G.currentTurn(room);
  for (const [el, p] of [["seatRight", right], ["seatLeft", left]]) {
    $(el).innerHTML = seatHTML(p);
    $(el).classList.toggle("empty-seat", !p);
    $(el).classList.toggle("is-turn", !!p && p === turn);
  }
  $("mine").classList.toggle("is-turn", turn === pid);
  renderFight(turn);

  // 「计算机」专业的能力：只有手里或面前有这张牌的人，日常牌堆下面才出现「偷看」
  const COMPUTER = 21;
  const canPeek = room.hands[pid].includes(COMPUTER) || room.fronts[pid].includes(COMPUTER);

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
        </div>
        ${kind === "door" && canPeek ? `<button class="btn small peek-btn" data-peek="door" title="「计算机」专业的能力，只有你看得到这个按钮">偷看堆顶</button>` : ""}
      </div>
      <div class="pile">
        ${top ? cardHTML(top, { attrs: `data-discards="${kind}"` }) : `<div class="slot">弃牌堆</div>`}
        <div class="label">弃牌 ${dis.length} 张</div>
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
    ? room.table.map(t => `<div class="table-item">${cardHTML(t.c, { attrs: zoneAttr(t.c, "table") })}<span class="by">${esc(room.players[t.by]?.name || "")}${t.side ? ` · 加给${t.side === "monster" ? "怪物" : "打怪方"}` : ""}</span></div>`).join("")
    : `<span class="empty">明抽和打出来的牌放在这里，大家都看得到</span>`;

  // 桌面下方显示最新一条记录，有新动静时闪一下
  const last = room.log[room.log.length - 1];
  $("lastLog").textContent = last ? last.s : "";
  if (last && lastLogT !== null && last.t !== lastLogT) {
    const el = $("lastLog");
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  }
  lastLogT = last ? last.t : 0;

  // 我自己
  const me = room.players[pid], hand = room.hands[pid];
  $("mine").innerHTML = `
    <div class="me-head">
      <div class="avatar">${initial(me.name)}</div>
      ${turn === pid ? `<span class="turn-tag">轮到你了</span>` : ""}
      <span class="player-name">${esc(me.name)}（你）</span>
      ${levelHTML(pid)}
      <div class="bar"><i style="width:${(me.level || 1) * 10}%"></i></div>
    </div>
    <div class="me-zones">
      <div class="me-front">
        <div class="zone-label"><i class="dot blue"></i>我面前（大家都看得到）</div>
        <div class="front-col" style="margin-top:6px">${frontHTML(pid)}</div>
      </div>
      <div class="me-hand">
        <div class="zone-label"><i class="dot purple"></i>我的手牌 ${hand.length} 张（只有你看得到）
          ${hand.length > G.handLimit(room, pid) ? `<span class="hand-warn">超过 ${G.handLimit(room, pid)} 张，结束回合前要把多的给等级最低的人</span>` : ""}
        </div>
        <div class="hand-row">${hand.length ? hand.map(id => cardHTML(id, { attrs: zoneAttr(id, "hand:" + pid) })).join("") : `<span class="empty">没有手牌</span>`}</div>
      </div>
    </div>`;

  refreshModal();
}

// ---------- 回合和战斗提示 ----------
const signed = v => (v > 0 ? "+" : "") + v;

function renderFight(turn) {
  const tName = esc(room.players[turn]?.name || "");
  const mine = turn === pid;
  const f = calcFight(room);
  // 战斗中「结束回合」放在下面的提示框里，上面就不重复了
  const head = `<div class="fight-head">
      <span class="turn-now"><i class="dot green"></i>${mine ? "轮到你的回合" : `轮到 ${tName} 的回合`}</span>
      ${mine ? (f ? "" : `<button class="btn small primary" data-endturn>结束回合</button>`) : `<span class="tiny muted">等 ${tName} 出牌</span>`}
    </div>`;
  if (!f) {
    $("fight").innerHTML = head;
    $("fight").classList.remove("active", "win", "lose");
    return;
  }
  $("fight").classList.add("active");
  $("fight").classList.toggle("win", f.win);
  $("fight").classList.toggle("lose", !f.win);

  const others = room.order.filter(p => p !== turn);
  const helperRow = mine
    ? `<div class="helper-row"><span class="tiny muted">请人帮忙：</span>${others.map(p =>
        `<button class="btn small ${f.helper === p ? "primary" : ""}" data-helper="${p}">${esc(room.players[p].name)}</button>`).join("")}
        ${f.helper ? `<button class="btn small ghost" data-helper="">不请了</button>` : ""}</div>`
    : (f.helper ? `<div class="tiny muted">${esc(room.players[f.helper].name)} 在帮忙</div>` : "");

  const side = (title, total, parts, key) => `
    <div class="side">
      <div class="side-title">${title}</div>
      <div class="side-total">${total}</div>
      <div class="adj"><button data-adj="${key}" data-d="-1" title="手动减 1">−</button><span>手动</span><button data-adj="${key}" data-d="1" title="手动加 1">+</button></div>
      <ul class="parts">${parts.map(x => `<li><span>${esc(x.label)}</span><b>${signed(x.v)}</b></li>`).join("")}</ul>
    </div>`;

  let verdict;
  if (f.win) {
    const lvText = f.levels > 0 ? `升 ${f.levels} 级（到 ${f.newLevel} 级）` : "已经 10 级了";
    verdict = `<div class="verdict good">
      <b>${f.tie ? "打平，博士生算你赢！" : `能打赢！（多 ${f.H - f.M}）`}</b>
      <div>打赢后：${lvText}，暗抽 <b>${f.treasures}</b> 张宝藏牌${f.helper ? "，宝藏怎么分你们商量" : ""}。</div>
      <div class="tiny muted">升级点自己名字旁边的 +，宝藏点宝藏牌堆的「暗抽」，弄好后清空桌面。</div>
      ${mine ? `<div class="verdict-btns"><button class="btn small" data-cleartable>清空桌面</button><button class="btn small primary" data-endturn>结束回合</button></div>` : ""}
    </div>`;
  } else {
    verdict = `<div class="verdict bad">
      <b>${f.tie ? "打平算怪物赢" : `还打不过（差 ${f.M - f.H + 1}）`}</b>
      <div>可以请人帮忙、打一次性道具，或者掷骰逃跑：5–6 成功。</div>
      ${f.escapeNotes.map(s => `<div class="tiny">${esc(s)}</div>`).join("")}
      ${f.bads.length ? `<div class="tiny bad-text">逃跑失败的恶果：${f.bads.map(esc).join("；")}</div>` : ""}
      ${mine ? `<div class="verdict-btns"><button class="btn small" data-rolldice>掷骰逃跑</button><button class="btn small" data-cleartable>清空桌面</button><button class="btn small primary" data-endturn>结束回合</button></div>` : ""}
    </div>`;
  }

  $("fight").innerHTML = head + `
    <div class="versus">
      ${side(`${tName}${f.helper ? " + " + esc(room.players[f.helper].name) : ""}`, f.H, f.hero, "hero")}
      <div class="vs">VS</div>
      ${side("怪物", f.M, f.monster, "monster")}
    </div>
    ${helperRow}
    ${verdict}`;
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
  if (modalState.kind === "overflow") return openOverflow(true);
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
  const c = BY_ID[id];
  const canFront = ["装备", "专业", "身份", "随从", "诅咒"].includes(c.type);
  const inFight = room.table.some(t => BY_ID[t.c].type === "怪物");
  const fighterName = esc(room.players[G.currentTurn(room)]?.name || "");
  const fightBtns = c.type === "一次性道具" && /\d/.test(c.value) && inFight
    ? `<div class="note">用在战斗里，加给哪一边？</div><div class="give-row">${btn(`${fighterName} 这边`, "fight:hero", "primary")}${btn("怪物", "fight:monster")}</div>`
    : "";
  if (z === "hand" && owner === pid) {
    actions = fightBtns + btn("打到桌面", "table", fightBtns ? "" : "primary") + (canFront ? btn("放到我面前", "front:" + pid) : "") + btn("弃掉", "discard") + giveRow;
  } else if (z === "front" && owner === pid) {
    actions = btn("收回手牌", "hand:" + pid) + btn("打到桌面", "table") + btn("弃掉", "discard") + giveRow;
  } else if (z === "front") {
    actions = `<div class="note">这是 ${esc(room.players[owner].name)} 面前的牌，只有 ta 自己能动</div>`;
  } else if (z === "table") {
    actions = btn("收进我的手牌", "hand:" + pid, "primary") + (canFront ? btn("放到我面前", "front:" + pid) : "") + btn("放进弃牌堆", "discard");
  } else if (z === "discard") {
    actions = btn("拿回我的手牌", "hand:" + pid);
  }
  openModal(`${cardHTML(id, { big: true })}<div class="actions">${actions}</div>`, { id, zone });
}

// 结束回合前手牌超了：把多的给等级最低的人（自己最低就弃掉）
function openOverflow(refresh = false) {
  const hand = room.hands[pid], limit = G.handLimit(room, pid);
  const extra = hand.length - limit;
  if (extra <= 0) {
    if (refresh) { closeModal(); toast("手牌处理好了，可以结束回合了"); }
    return;
  }
  const targets = G.overflowTargets(room, pid);
  const who = targets.length ? targets.map(p => esc(room.players[p].name)).join(" 或 ") : "";
  const rows = hand.map(id => `<div class="of-row">
      ${cardHTML(id, { mini: true, attrs: "disabled" })}
      <div class="of-btns">${targets.length
        ? targets.map(p => `<button class="btn small" data-of="${id}" data-to="hand:${p}">给 ${esc(room.players[p].name)}</button>`).join("")
        : `<button class="btn small" data-of="${id}" data-to="discard">弃掉</button>`}</div>
    </div>`).join("");
  openModal(`<h2>手牌多了 ${extra} 张</h2>
    <p class="muted">你有 ${hand.length} 张手牌，上限是 ${limit} 张。${targets.length
      ? `多的要给等级最低的人：${who}。`
      : "你自己就是等级最低的，多的弃掉。"}处理完才能结束回合。</p>
    <div class="of-list">${rows}</div>`, { kind: "overflow" });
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
    if (ds.move === "front:" + pid) {
      const chk = G.frontCheck(room, pid, id);
      if (!chk.ok) {
        if (!chk.swap) return toast(chk.msg);
        const olds = chk.swap.map(x => `「${esc(BY_ID[x].name)}」`).join("");
        const whereTo = chk.swapTo === "discard" ? "进弃牌堆" : "收回手牌";
        return confirmBox(`${esc(chk.msg)}。<br>要把${olds}${whereTo}，换上「${esc(BY_ID[id].name)}」吗？`, "换上",
          () => act(r => G.swapIntoFront(r, pid, id, zone)));
      }
    }
    return act(r => G.move(r, pid, id, zone, ds.move));
  }
  if (ds.card) {
    // 在弃牌堆列表里点牌：换成这张牌的弹窗
    return openCard(Number(ds.card), ds.zone);
  }
  if (ds.discards) return openDiscards(ds.discards);
  if ("endturn" in ds) {
    if (room.hands[pid].length > G.handLimit(room, pid)) return openOverflow();
    return act(r => G.endTurn(r, pid));
  }
  if (ds.of) {
    const id = Number(ds.of);
    return act(r => G.move(r, pid, id, "hand:" + pid, ds.to));
  }
  if ("helper" in ds) return act(r => G.setHelper(r, pid, ds.helper));
  if (ds.adj) return act(r => G.adjustFight(r, pid, ds.adj, Number(ds.d)));
  if ("cleartable" in ds) return act(r => G.clearTable(r, pid));
  if ("rolldice" in ds) return act(r => G.rollDice(r, pid));
  if (ds.peek) {
    const deck = room.decks.door;
    const top = deck[deck.length - 1];
    if (!top) return toast("日常牌堆是空的");
    act(r => { G.log(r, `${G.nameOf(r, pid)} 用「计算机」偷看了日常牌堆最上面的一张`); return true; });
    return openModal(`<h2>日常牌堆最上面的一张（只有你看得到）</h2>${cardHTML(top, { big: true })}
      <div class="actions"><button class="btn" data-close>看完了，放回去</button></div>`);
  }
  if (ds.kick) {
    const name = room.players[ds.kick]?.name || "";
    return confirmBox(`把「${esc(name)}」这个座位移出房间？ta 的手牌和面前的牌都会进弃牌堆。如果 ta 只是暂时掉线，不要移出。`, "移出房间", () => act(r => G.removePlayer(r, pid, ds.kick)));
  }
  if (ds.draw) return act(r => G.draw(r, pid, ds.draw, ds.open === "1"));
  if (ds.reshuffle) return act(r => G.shuffleDiscardBack(r, pid, ds.reshuffle));
  if (ds.level) return act(r => G.setLevel(r, pid, ds.level, Number(ds.d)));

});

function showRules() { openModal(RULES_HTML); $("modal").querySelector(".modal-box").classList.add("wide-box"); }
$("rulesBtn").onclick = showRules;
function setDrawer(open) { $("logDrawer").hidden = !open; localStorage.setItem("mj_log_open", open ? "1" : ""); }
$("logBtn").onclick = () => setDrawer($("logDrawer").hidden);
$("closeLog").onclick = () => setDrawer(false);
$("lastLog").onclick = () => setDrawer(true);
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
