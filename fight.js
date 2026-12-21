// 战斗计算：根据桌面上的牌、打怪的人面前的牌，算出双方战斗力和结果
// 只给提示，不会自动改任何数据
import { BY_ID } from "./cards.js";

const num = v => parseInt(String(v || "").replace(/[^\d-]/g, ""), 10) || 0;
const has = (list, id) => list.includes(id);

// 卡牌编号
const C = {
  chem: 19, phys: 20, cs: 21, bio: 22,
  undergrad: 23, grad: 24, phd: 25, postdoc: 26,
  bonusQ: 27, goggles: 30, labcoat: 32, laptop: 34, map: 38, senior: 48,
  defense: 12,
};

// 一个人自己的战斗力：等级 + 面前装备和随从（含专业带来的额外加成）
function personPower(room, p) {
  const front = room.fronts[p] || [];
  const lv = room.players[p]?.level || 1;
  const parts = [{ label: `${room.players[p]?.name || ""} 的等级`, v: lv }];
  const chemOrBio = has(front, C.chem) || has(front, C.bio);
  for (const id of front) {
    const c = BY_ID[id];
    if (c.type !== "装备" && c.type !== "随从") continue;
    let v = num(c.value);
    let note = "";
    if ((id === C.goggles || id === C.labcoat) && chemOrBio) { v += 1; note = "（专业额外 +1）"; }
    if (id === C.laptop && has(front, C.cs)) { v += 2; note = "（计算机额外 +2）"; }
    if (v) parts.push({ label: c.name + note, v });
  }
  return parts;
}

// 某只怪物对打怪的人的额外加减
function monsterMod(id, front) {
  const f = x => has(front, x);
  switch (id) {
    case 3: return f(C.chem) ? { v: -2, why: "化学专业 -2" } : null;
    case 7: return (f(C.chem) || f(C.phys) || f(C.bio)) ? { v: 3, why: "实验类专业 +3" } : null;
    case 8: return f(C.cs) ? { v: 3, why: "计算机专业 +3" } : null;
    case 9:
      if (f(C.grad) || f(C.phd) || f(C.postdoc)) return { v: 3, why: "研究生以上 +3" };
      if (f(C.undergrad)) return { v: -3, why: "本科生 -3" };
      return null;
    case 11: return f(C.bio) ? { v: -3, why: "生物专业 -3" } : null;
    default: return null;
  }
}

export function calcFight(room) {
  const fighter = room.turn;
  if (!fighter || !room.players[fighter]) return null;
  const monsters = room.table.filter(t => BY_ID[t.c].type === "怪物");
  if (!monsters.length) return null;

  const fight = room.fight || {};
  const front = room.fronts[fighter] || [];

  // 打怪的一方
  const hero = personPower(room, fighter);
  const helper = fight.helper && fight.helper !== fighter && room.players[fight.helper] ? fight.helper : null;
  if (helper) for (const x of personPower(room, helper)) hero.push({ ...x, label: "帮手 · " + x.label });

  // 怪物一方
  const monster = [];
  let treasures = 0, levels = 1;
  for (const t of monsters) {
    const c = BY_ID[t.c];
    monster.push({ label: c.name, v: num(c.value) });
    const m = monsterMod(t.c, front);
    if (m) monster.push({ label: `${c.name}：${m.why}`, v: m.v });
    const draw = (c.effect.match(/抽(\d+)张宝藏/) || [])[1];
    treasures += num(draw);
    if (t.c === C.defense) levels += 1;
  }
  for (const t of room.table) {
    if (t.c === C.bonusQ) { monster.push({ label: "附加题", v: 5 }); treasures += 1; }
  }

  // 一次性道具：打出时选了给哪一边
  for (const t of room.table) {
    const c = BY_ID[t.c];
    if (c.type !== "一次性道具" || !num(c.value)) continue;
    const item = { label: `${c.name}（${room.players[t.by]?.name || ""} 打的）`, v: num(c.value) };
    (t.side === "monster" ? monster : hero).push(item);
  }

  // 手动加减（比如「下一场战斗 -2」、化学专业弃牌加成）
  if (fight.adjHero) hero.push({ label: "手动加减", v: fight.adjHero });
  if (fight.adjMonster) monster.push({ label: "手动加减", v: fight.adjMonster });

  const sum = list => list.reduce((s, x) => s + x.v, 0);
  const H = sum(hero), M = sum(monster);
  const tieWins = has(front, C.phd);
  const win = H > M || (H === M && tieWins);

  // 第 10 级必须靠打怪升上去；不能超过 10 级
  const lv = room.players[fighter].level || 1;
  const newLevel = Math.min(10, lv + levels);

  // 输了：恶果和逃跑提示
  const bads = monsters.map(t => BY_ID[t.c]).filter(c => c.bad).map(c => `${c.name}：${c.bad}`);
  const escapeNotes = [];
  if (has(front, C.map)) escapeNotes.push("地图 App：逃跑掷骰 +1，4–6 就成功");
  if (has(front, C.phys)) escapeNotes.push("物理专业：逃跑失败可以重掷一次");

  return {
    fighter, helper, hero, monster, H, M, win,
    tie: H === M, tieWins,
    treasures, levels: newLevel - lv, newLevel,
    bads, escapeNotes,
  };
}
