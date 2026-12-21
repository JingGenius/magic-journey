// 数据同步层：正常情况下用 Firebase；网址后面加 ?mock=1 时用浏览器本地存储（只用来在一台电脑上测试）
import { firebaseConfig } from "./firebase-config.js";

const FB = "https://www.gstatic.com/firebasejs/10.12.2/";

export async function createStore() {
  const params = new URLSearchParams(location.search);
  if (params.has("mock")) return mockStore();
  return firebaseStore();
}

async function firebaseStore() {
  const { initializeApp } = await import(FB + "firebase-app.js");
  const db = await import(FB + "firebase-database.js");
  const app = initializeApp(firebaseConfig);
  const database = db.getDatabase(app);
  const roomRef = code => db.ref(database, "rooms/" + code);

  return {
    async get(code) {
      const snap = await db.get(roomRef(code));
      return snap.val();
    },
    async exists(code) {
      return !!(await this.get(code));
    },
    async create(code, room) {
      await db.set(roomRef(code), room);
    },
    subscribe(code, cb) {
      return db.onValue(roomRef(code), snap => cb(snap.val()));
    },
    async transact(code, fn) {
      let result;
      await db.runTransaction(roomRef(code), cur => {
        if (!cur) return cur; // 本地还没数据，等服务器的真实数据再算一次
        result = fn(cur);
        return result === false ? undefined : cur;
      });
      return result;
    },
    markOnline(code, pid) {
      const r = db.ref(database, `rooms/${code}/players/${pid}/online`);
      db.set(r, true);
      db.onDisconnect(r).set(false);
    },
  };
}

function mockStore() {
  const key = code => "mock_room_" + code;
  const listeners = {};
  const read = code => JSON.parse(localStorage.getItem(key(code)) || "null");
  const notify = code => (listeners[code] || []).forEach(cb => cb(read(code)));
  window.addEventListener("storage", e => {
    if (e.key && e.key.startsWith("mock_room_")) notify(e.key.slice(10));
  });
  return {
    async get(code) { return read(code); },
    async exists(code) { return !!read(code); },
    async create(code, room) { localStorage.setItem(key(code), JSON.stringify(room)); notify(code); },
    subscribe(code, cb) {
      (listeners[code] ||= []).push(cb);
      setTimeout(() => cb(read(code)), 0);
    },
    async transact(code, fn) {
      const cur = read(code);
      if (!cur) return;
      const result = fn(cur);
      if (result !== false) {
        localStorage.setItem(key(code), JSON.stringify(cur));
        notify(code);
      }
      return result;
    },
    markOnline(code, pid) {
      this.transact(code, r => { if (r.players?.[pid]) r.players[pid].online = true; });
    },
  };
}
