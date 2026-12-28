// 暗号化したファイル（e/ の中）を、読むたびに合言葉で戻して返す。一度読んだものは端末に残し、通信がなくても開けるようにする。
const CACHE = "hub-1";
const base = new URL("./", self.location).pathname;
let open = null; // { key, files }
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const decrypt = async (key, buf) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12)));
async function stored(path, fresh) {
  const cache = await caches.open(CACHE); const url = base + path;
  if (!fresh) { const hit = await cache.match(url); if (hit) return hit; }
  try {
    const res = await fetch(url, fresh ? { cache: "no-cache" } : undefined);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await cache.put(url, res.clone()).catch(() => {});
    return res;
  } catch (e) { const hit = await cache.match(url); if (hit) return hit; throw e; }
}
async function unlock(text) {
  const raw = Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const list = await (await stored("list.bin", true)).arrayBuffer();
  open = { key, files: JSON.parse(new TextDecoder().decode(await decrypt(key, list))) };
  // 古い版のファイルを片付ける
  const cache = await caches.open(CACHE); const used = new Set(Object.values(open.files).map((f) => `${base}e/${f[0]}`));
  for (const r of await cache.keys()) { const p = new URL(r.url).pathname; if (p.startsWith(`${base}e/`) && !used.has(p)) await cache.delete(r); }
}
self.addEventListener("message", (e) => {
  e.waitUntil((async () => {
    let answer = "ok";
    try {
      await unlock(e.data.key);
      await (await caches.open(CACHE)).put(`${base}__key`, new Response(e.data.key));
    } catch (err) { answer = err instanceof TypeError || /HTTP/.test(err.message) ? "error" : "wrong"; }
    e.ports[0].postMessage(answer);
    // PDFを出す部品は先に取っておく。通信のない所で初めて問題を開いても表示できるように
    if (answer !== "ok") return;
    const parts = Object.keys(open.files).filter((n) => n.startsWith("chunks/") || n === "pdf.worker.js");
    for (const n of parts) await stored(`e/${open.files[n][0]}`).catch(() => {});
  })());
});
const SHELL = new Set(["", "index.html", "boot.js", "icon.png"]);
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(base)) return;
  const path = decodeURIComponent(url.pathname.slice(base.length));
  if (SHELL.has(path)) { e.respondWith(stored(path, true)); return; }
  e.respondWith((async () => {
    // 端末が sw.js を止めて起こし直したときは、控えた合言葉で開け直す
    if (!open) { const k = await (await caches.open(CACHE)).match(`${base}__key`); if (k) await unlock(await k.text()); }
    const f = open?.files[path];
    if (!f) return new Response("", { status: 404 });
    return new Response(await decrypt(open.key, await (await stored(`e/${f[0]}`)).arrayBuffer()), { headers: { "content-type": f[1] } });
  })().catch(() => new Response("", { status: 503 })));
});
