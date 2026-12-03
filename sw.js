/**
 * Service worker d'Analysé : après une première visite, le site s'ouvre et analyse HORS LIGNE
 * (Stockfish et tous les fichiers sont gardés sur l'appareil).
 *
 * Sa configuration (version + liste des fichiers) est écrite par build_dist.py dans sw-config.js à chaque
 * publication : une nouvelle version change le nom du cache, l'ancien est supprimé, et les visiteurs reçoivent
 * la mise à jour. En développement (serve.py), ce fichier n'existe pas : le worker ne met rien en cache.
 * La logique est testée par tests/sw-harness.js.
 */
try {
  importScripts("sw-config.js"); // définit self.SW_VERSION et self.SW_PRECACHE
} catch {
  /* développement : pas de configuration */
}
const CACHE = `analyse-${self.SW_VERSION ?? "dev"}`;
const PRECACHE = self.SW_PRECACHE ?? [];

self.addEventListener("install", (event) => {
  // cache: "reload" : on télécharge la version publiée, jamais une ancienne gardée par le cache HTTP du navigateur.
  const fresh = PRECACHE.map((url) => new Request(url, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith("analyse-") && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  // Seulement les fichiers du site : les appels à Chess.com et Lichess ne sont jamais interceptés ni mis en cache.
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(answer(request));
});

async function answer(request) {
  const cache = await caches.open(CACHE);
  if (request.mode === "navigate") {
    // Page : le réseau d'abord (version la plus récente), le cache seulement hors ligne.
    try {
      return await fetch(request);
    } catch {
      return (await cache.match("index.html")) ?? Response.error();
    }
  }
  // Fichiers du site (versionnés par le nom du cache) : le cache d'abord, c'est instantané et ça marche hors ligne.
  return (await cache.match(request.url, { ignoreSearch: true })) ?? fetch(request);
}
