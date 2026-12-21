// 游戏规则里"挪牌"的部分：每个函数都直接修改房间数据 r，并写一条记录
import { CARDS, BY_ID } from "./cards.js";

export const MAX_PLAYERS = 3;
export const KINDS = { door: "日常牌", treasure: "宝藏牌" };

// Firebase 不存空数组，读回来可能是 undefined 或对象，这里统一变回数组
export function arr(x) {
  if (Array.isArray(x)) return x.filter(v => v !== null && v !== undefined);
  if (x && typeof x === "object") return Object.keys(x).sort((a, b) => a - b).map(k => x[k]).filter(v => v != null);
  return [];
}

export function normalize(r) {
  r.players ||= {};
  r.order = arr(r.order);
  r.decks ||= {}; r.discards ||= {};
  for (const k of Object.keys(KINDS)) {
    r.decks[k] = arr(r.decks[k]);
    r.discards[k] = arr(r.discards[k]);
  }
  r.table = arr(r.table);
  r.hands ||= {}; r.fronts ||= {};
  for (const p of r.order) {
    r.hands[p] = arr(r.hands[p]);
    r.fronts[p] = arr(r.fronts[p]);
  }
  r.log = arr(r.log);
  return r;
}

export function shuffle(a) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

export const kindOf = id => (BY_ID[id].deck === "日常牌" ? "door" : "treasure");
export const nameOf = (r, p) => r.players[p]?.name || "某人";
const q = id => `「${BY_ID[id].name}」`;

export function log(r, s) {
  r.log.push({ t: Date.now(), s });
  if (r.log.length > 60) r.log = r.log.slice(-60);
}

export function newRoom(pid, name) {
  return normalize({
    created: Date.now(),
    started: false,
    players: { [pid]: { name, level: 1, online: true } },
    order: [pid],
    log: [{ t: Date.now(), s: `${name} 建了房间` }],
  });
}

export function join(r, pid, name) {
  if (r.players[pid]) { r.players[pid].name = name; return true; }
  if (r.order.length >= MAX_PLAYERS) return "房间已经满了（最多 3 人）";
  r.players[pid] = { name, level: 1, online: true };
  r.order.push(pid);
  r.hands[pid] = []; r.fronts[pid] = [];
  log(r, `${name} 进了房间`);
  return true;
}

// 开新局：洗牌、每人发 3 张日常牌 + 3 张宝藏牌、等级回到 1
export function startGame(r, me) {
  r.decks.door = shuffle(CARDS.filter(c => c.deck === "日常牌").map(c => c.id));
  r.decks.treasure = shuffle(CARDS.filter(c => c.deck === "宝藏牌").map(c => c.id));
  r.discards = { door: [], treasure: [] };
  r.table = [];
  for (const p of r.order) {
    r.players[p].level = 1;
    r.fronts[p] = [];
    r.hands[p] = [...r.decks.door.splice(-3), ...r.decks.treasure.splice(-3)];
  }
  r.started = true;
  r.dice = null;
  r.turn = me; // 点开新局的人先来
  r.fight = null;
  r.log = []; // 新的一局，记录从头开始
  log(r, `${nameOf(r, me)} 开了新的一局，每人发了 3 张日常牌和 3 张宝藏牌`);
}

// 牌堆空了就把弃牌洗回去
function ensureDeck(r, kind) {
  if (r.decks[kind].length) return true;
  if (!r.discards[kind].length) return false;
  r.decks[kind] = shuffle(r.discards[kind]);
  r.discards[kind] = [];
  log(r, `${KINDS[kind]}抽完了，弃牌堆洗回去当新牌堆`);
  return true;
}

export function draw(r, me, kind, open) {
  if (!ensureDeck(r, kind)) return `${KINDS[kind]}堆和弃牌堆都空了`;
  const id = r.decks[kind].pop();
  if (open) {
    r.table.push({ c: id, by: me });
    log(r, `${nameOf(r, me)} 明抽了${KINDS[kind]}${q(id)}`);
  } else {
    r.hands[me].push(id);
    log(r, `${nameOf(r, me)} 暗抽了一张${KINDS[kind]}`);
  }
  return true;
}

export function shuffleDiscardBack(r, me, kind) {
  if (!r.discards[kind].length) return "弃牌堆是空的";
  r.decks[kind] = shuffle([...r.decks[kind], ...r.discards[kind]]);
  r.discards[kind] = [];
  log(r, `${nameOf(r, me)} 把${KINDS[kind]}弃牌堆洗回了牌堆`);
  return true;
}

// 区域写法：hand:玩家 / front:玩家 / table / discard
function take(r, zone, id) {
  const [z, p] = zone.split(":");
  let list;
  if (z === "hand") list = r.hands[p];
  else if (z === "front") list = r.fronts[p];
  else if (z === "discard") list = r.discards[kindOf(id)];
  else if (z === "table") {
    const i = r.table.findIndex(t => t.c === id);
    if (i < 0) return false;
    r.table.splice(i, 1);
    return true;
  }
  const i = list ? list.indexOf(id) : -1;
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}

function put(r, zone, id, me) {
  const [z, p] = zone.split(":");
  if (z === "hand") r.hands[p].push(id);
  else if (z === "front") r.fronts[p].push(id);
  else if (z === "discard") r.discards[kindOf(id)].push(id);
  else if (z === "table") r.table.push({ c: id, by: me });
  else if (z === "fight") r.table.push({ c: id, by: me, side: p }); // fight:hero / fight:monster
}

export function move(r, me, id, from, to) {
  if (to.startsWith("front:") && !from.startsWith("front:" + to.slice(6))) {
    const chk = frontCheck(r, to.slice(6), id);
    if (!chk.ok) return chk.msg;
  }
  if (!take(r, from, id)) return "这张牌已经不在那里了，可能别人刚动过";
  put(r, to, id, me);
  const who = nameOf(r, me);
  const [fz] = from.split(":");
  const [tz, tp] = to.split(":");
  const other = tp ? nameOf(r, tp) : "";
  let s;
  if (tz === "table") s = `${who} 打出了${q(id)}`;
  else if (tz === "fight") s = `${who} 打出了${q(id)}，加给${tp === "monster" ? "怪物" : ` ${nameOf(r, r.turn)} 这边`}`;
  else if (tz === "discard") s = `${who} 把${q(id)}放进了弃牌堆`;
  else if (tz === "front" && tp === me) s = `${who} 把${q(id)}放到了自己面前`;
  else if (tz === "front") s = `${who} 把${q(id)}放到了 ${other} 面前`;
  else if (tz === "hand" && tp === me) s = fz === "discard" ? `${who} 从弃牌堆拿回了${q(id)}` : `${who} 把${q(id)}收进了手牌`;
  else if (tz === "hand") s = fz === "hand" ? `${who} 给了 ${other} 一张手牌` : `${who} 把${q(id)}给了 ${other}`;
  log(r, s);
  return true;
}

export function clearTable(r, me) {
  if (!r.table.length) return "桌面已经是空的";
  for (const t of r.table) r.discards[kindOf(t.c)].push(t.c);
  r.table = [];
  r.fight = null;
  log(r, `${nameOf(r, me)} 清空了桌面，牌都进了弃牌堆`);
  return true;
}

export function setLevel(r, me, p, delta) {
  const pl = r.players[p];
  const lv = Math.max(1, Math.min(10, (pl.level || 1) + delta));
  if (lv === pl.level) return true;
  pl.level = lv;
  const who = p === me ? nameOf(r, me) : `${nameOf(r, me)} 把 ${nameOf(r, p)}`;
  log(r, `${who} ${delta > 0 ? "升" : "降"}到了 ${lv} 级${lv === 10 ? "，赢了！" : ""}`);
  return true;
}

export function rollDice(r, me) {
  const v = 1 + Math.floor(Math.random() * 6);
  r.dice = { v, by: me, n: (r.dice?.n || 0) + 1 };
  log(r, `${nameOf(r, me)} 掷出了 ${v} 点`);
  return true;
}

// 把某个座位移出房间：ta 的手牌和面前的牌都进弃牌堆
export function removePlayer(r, me, p) {
  if (!r.players[p]) return "这个人已经不在房间里了";
  if (p === me) return "不能把自己移出去";
  const name = nameOf(r, p);
  for (const id of [...r.hands[p], ...r.fronts[p]]) r.discards[kindOf(id)].push(id);
  for (const t of r.table) if (t.by === p) t.by = me;
  delete r.players[p]; delete r.hands[p]; delete r.fronts[p];
  r.order = r.order.filter(x => x !== p);
  log(r, `${nameOf(r, me)} 把 ${name} 的座位移出了房间，ta 的牌都进了弃牌堆`);
  return true;
}

// ---------- 回合和战斗 ----------
export function currentTurn(r) {
  return r.players[r.turn] ? r.turn : r.order[0];
}

export function endTurn(r, me) {
  const cur = currentTurn(r);
  const extra = r.hands[cur].length - handLimit(r, cur);
  if (extra > 0) return `${nameOf(r, cur)} 手牌多了 ${extra} 张，先处理完才能结束回合`;
  const i = r.order.indexOf(cur);
  const next = r.order[(i + 1) % r.order.length];
  r.turn = next;
  r.fight = null;
  log(r, `${nameOf(r, cur)} 结束了回合，轮到 ${nameOf(r, next)}`);
  return true;
}

export function setHelper(r, me, helper) {
  r.fight ||= {};
  r.fight.helper = helper || null;
  log(r, helper ? `${nameOf(r, helper)} 来帮 ${nameOf(r, currentTurn(r))} 打怪` : `${nameOf(r, currentTurn(r))} 不请人帮忙了`);
  return true;
}

export function adjustFight(r, me, side, delta) {
  r.fight ||= {};
  const k = side === "monster" ? "adjMonster" : "adjHero";
  r.fight[k] = (r.fight[k] || 0) + delta;
  return true;
}

// ---------- 面前能放什么、手牌上限 ----------
// 装备位置：头部、身体、脚部各 1；手上 2 格（单手占 1、双手占 2）；大件 1 件；其他不限
export function slotOf(id) {
  const c = BY_ID[id];
  if (c.type !== "装备") return null;
  const e = c.effect;
  const slot = e.startsWith("头部") ? "头部" : e.startsWith("身体") ? "身体" : e.startsWith("脚部") ? "脚部"
    : e.startsWith("双手") ? "双手" : e.startsWith("单手") ? "单手" : "其他";
  return { slot, big: e.includes("大件") };
}

const FRONT_OK = ["装备", "专业", "身份", "随从", "诅咒"];

// 检查 id 能不能放到 p 面前。能放返回 {ok:true}；
// 放不下但可以换：{ok:false, msg, swap:[要换下来的牌], swapTo:"hand"|"discard"}；完全不行：{ok:false, msg}
export function frontCheck(r, p, id) {
  const c = BY_ID[id];
  const front = r.fronts[p] || [];
  if (!FRONT_OK.includes(c.type)) return { ok: false, msg: `「${c.name}」是${c.type}，不能放到面前` };
  if (c.type === "专业" || c.type === "身份") {
    const old = front.filter(x => BY_ID[x].type === c.type);
    if (old.length) return { ok: false, msg: `每人只能有 1 个${c.type}，你已经有「${BY_ID[old[0]].name}」了`, swap: old, swapTo: "discard" };
    return { ok: true };
  }
  const s = slotOf(id);
  if (!s) return { ok: true };
  const eq = front.map(x => ({ id: x, ...slotOf(x) })).filter(x => x.slot);
  let clash = [];
  if (["头部", "身体", "脚部"].includes(s.slot)) clash = eq.filter(x => x.slot === s.slot);
  if (s.slot === "单手" || s.slot === "双手") {
    const hands = eq.filter(x => x.slot === "单手" || x.slot === "双手");
    const used = hands.reduce((n, x) => n + (x.slot === "双手" ? 2 : 1), 0);
    const need = s.slot === "双手" ? 2 : 1;
    if (used + need > 2) clash = s.slot === "双手" ? hands : hands.filter(x => x.slot === "双手").concat(hands.filter(x => x.slot === "单手")).slice(0, 1);
  }
  if (s.big) clash = clash.concat(eq.filter(x => x.big && !clash.includes(x)));
  if (!clash.length) return { ok: true };
  const where = s.big && eq.some(x => x.big) && !["头部", "身体", "脚部"].includes(s.slot) ? "大件" : s.slot === "单手" || s.slot === "双手" ? "手上" : s.slot;
  return {
    ok: false,
    msg: `${where}的位置已经有「${clash.map(x => BY_ID[x.id].name).join("」「")}」了`,
    swap: clash.map(x => x.id),
    swapTo: "hand",
  };
}

// 换装备：旧的收回手牌（专业、身份进弃牌堆），再把新的放上去
export function swapIntoFront(r, me, id, from) {
  const chk = frontCheck(r, me, id);
  if (chk.ok) return move(r, me, id, from, "front:" + me);
  if (!chk.swap) return chk.msg;
  for (const old of chk.swap) {
    const res = move(r, me, old, "front:" + me, chk.swapTo === "discard" ? "discard" : "hand:" + me);
    if (res !== true) return res;
  }
  const again = frontCheck(r, me, id);
  if (!again.ok) return again.msg;
  return move(r, me, id, from, "front:" + me);
}

export function handLimit(r, p) {
  return (r.fronts[p] || []).includes(23) ? 6 : 5; // 本科生手牌上限 +1
}

// 手牌超了要给谁：等级最低的其他人；如果自己就是最低（或并列最低），多的弃掉
export function overflowTargets(r, p) {
  const lv = q => r.players[q]?.level || 1;
  const others = r.order.filter(q => q !== p);
  if (!others.length) return [];
  const min = Math.min(...others.map(lv));
  if (lv(p) <= min) return [];
  return others.filter(q => lv(q) === min);
}
