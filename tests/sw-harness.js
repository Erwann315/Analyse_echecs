/**
 * Banc d'essai du service worker (sw.js).
 *
 * Un navigateur de test n'accepte pas toujours d'enregistrer un vrai service worker. On teste donc sa LOGIQUE
 * dans un Worker ordinaire : sw.js est chargé tel quel, et on lui envoie de faux événements
 * (install, activate, fetch). Le résultat est renvoyé à la page de tests par postMessage.
 */
self.SW_VERSION = "test";
self.SW_PRECACHE = ["/manifest.webmanifest", "/icons/icon-192.png"];

// On capture les écouteurs que sw.js enregistre, pour pouvoir les déclencher nous-mêmes.
const listeners = {};
const realAdd = self.addEventListener.bind(self);
self.addEventListener = (type, fn) => (listeners[type] = fn);
self.skipWaiting = () => Promise.resolve();
self.clients = { claim: () => Promise.resolve() };
importScripts("../sw.js");
self.addEventListener = realAdd;

const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: Boolean(ok), detail: String(detail) });

/** Déclenche un événement « install » ou « activate » et attend sa fin. */
async function fire(type) {
  let pending;
  listeners[type]({ waitUntil: (p) => (pending = p) });
  await pending;
}

/** Envoie une requête au worker : renvoie sa réponse, ou null s'il l'ignore. */
async function handle(request) {
  const event = { request, respondWith: (p) => (event.answer = p) };
  listeners.fetch(event);
  return event.answer ? event.answer : null;
}

(async () => {
  const mine = ["analyse-test", "analyse-ancien", "autre-site"];
  try {
    for (const n of mine) await caches.delete(n);
    await (await caches.open("analyse-ancien")).put("/x", new Response("x"));
    await (await caches.open("autre-site")).put("/y", new Response("y"));

    await fire("install");
    const cache = await caches.open("analyse-test");
    const cached = (await cache.keys()).map((r) => new URL(r.url).pathname);
    check("install : tous les fichiers de la liste sont mis en cache", cached.includes("/manifest.webmanifest") && cached.includes("/icons/icon-192.png"), cached);

    await fire("activate");
    const names = await caches.keys();
    check("activate : l'ancienne version est supprimée, la nouvelle et les autres sites sont intacts",
      !names.includes("analyse-ancien") && names.includes("analyse-test") && names.includes("autre-site"), names);

    check("fetch : une requête POST est ignorée", (await handle({ method: "POST", url: location.origin + "/x", mode: "cors" })) === null);
    check("fetch : un appel à Chess.com n'est jamais intercepté", (await handle({ method: "GET", url: "https://api.chess.com/pub/player/x", mode: "cors" })) === null);

    self.fetch = () => Promise.reject(new Error("hors ligne")); // plus de réseau
    const asset = await handle({ method: "GET", url: location.origin + "/manifest.webmanifest?v=1", mode: "cors" });
    check("hors ligne : un fichier du site vient du cache (même avec ?v=…)", asset && asset.ok, asset && asset.status);

    let failed = false;
    try { await handle({ method: "GET", url: location.origin + "/absent.js", mode: "cors" }); } catch { failed = true; }
    check("hors ligne : un fichier jamais mis en cache échoue proprement", failed);

    await cache.put("index.html", new Response("<p>accueil</p>"));
    const page = await handle({ method: "GET", url: location.origin + "/", mode: "navigate" });
    check("hors ligne : une page s'ouvre grâce à index.html en cache", page && (await page.text()) === "<p>accueil</p>");
  } catch (e) {
    check("banc d'essai", false, e.message);
  } finally {
    for (const n of mine) await caches.delete(n);
  }
  postMessage(results);
})();
