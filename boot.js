// 合言葉を確かめ、sw.js に渡してからアプリを始める。中身のファイルはすべて暗号化してあり、sw.js が読むたびに戻す。
const say = (t) => { document.getElementById("say").textContent = t; };
const form = document.getElementById("form");
const saved = () => { try { return localStorage.getItem("hub-key"); } catch { return null; } };

// ---- 記録の置き場所。Claude の保存先と同じ形で、この端末の中（IndexedDB）に置く ----
const idb = new Promise((ok, ng) => {
  const r = indexedDB.open("hub-docs", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("docs");
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ng(r.error);
});
const run = async (mode, work) => {
  const t = (await idb).transaction("docs", mode);
  const q = work(t.objectStore("docs"));
  return new Promise((ok, ng) => { t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => ng(t.error); });
};
const snap = (id, data) => ({ id, exists: data !== undefined, data: () => data });
const db = {
  doc: (path) => ({
    get: async () => snap(path.split("/").pop(), await run("readonly", (s) => s.get(path))),
    set: (data) => run("readwrite", (s) => s.put(data, path)),
    delete: () => run("readwrite", (s) => s.delete(path)),
  }),
  collection: (name) => ({
    onSnapshot(next, error) {
      const range = IDBKeyRange.bound(`${name}/`, `${name}/\uffff`);
      Promise.all([run("readonly", (s) => s.getAllKeys(range)), run("readonly", (s) => s.getAll(range))]).then(([keys, rows]) => {
        const docs = keys.map((k, i) => snap(k.slice(name.length + 1), rows[i]));
        next({ docs, docChanges: () => docs.map((doc) => ({ type: "added", doc })), metadata: { fromCache: false, hasPendingWrites: false } });
      }, (e) => error?.({ code: String(e) }));
      return () => {};
    },
  }),
};
const downloads = { async save({ filename, data }) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data); a.download = filename; a.click();
} };
window.claude = { use: async (name) => ({ db, downloads })[name] ?? null };

/** 初めて開いたときだけ、計画などの元のデータを入れる */
async function seed() {
  if (await run("readonly", (s) => s.get("meta/seeded"))) return;
  const docs = await (await fetch("seed.json")).json();
  await run("readwrite", (s) => { for (const [k, v] of Object.entries(docs)) s.put(v, k); s.put({ at: Date.now() }, "meta/seeded"); });
  navigator.storage?.persist?.().catch(() => {});
}

async function worker() {
  if (!navigator.serviceWorker) throw new Error("sw");
  await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((ok) => navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }));
  return navigator.serviceWorker.controller;
}
const unlock = async (key) => {
  const sw = await worker();
  return new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = (e) => ok(e.data); sw.postMessage({ key }, [c.port2]); });
};

async function open(key) {
  form.hidden = true; say("読み込み中…");
  let result;
  try { result = await unlock(key); } catch { result = "error"; }
  if (result !== "ok") {
    say(result === "wrong" ? "合言葉が違うようです。もう一度入れてください。" : "読み込めませんでした。通信を確認して、もう一度試してください。");
    document.getElementById("key").value = key; form.hidden = false;
    return;
  }
  try { localStorage.setItem("hub-key", key); } catch { /* 覚えられなくても、アドレスの合言葉で開ける */ }
  try { await seed(); } catch { say("データを準備できませんでした。画面を開き直してください。"); return; }
  document.title = "資格勉強ハブ";
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = "app.css";
  css.onload = () => {
    document.getElementById("gate").remove();
    const js = document.createElement("script"); js.type = "module"; js.src = "app.js"; document.body.append(js);
  };
  css.onerror = () => { say("読み込めませんでした。通信を確認して、開き直してください。"); };
  document.head.append(css);
}
form.addEventListener("submit", (e) => { e.preventDefault(); void open(document.getElementById("key").value.trim()); });
const key = location.hash.slice(1) || saved();
if (key) void open(key); else { say("合言葉を入れてください。"); form.hidden = false; }
