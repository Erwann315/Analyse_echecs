/**
 * Import Chess.com via l'API publique (lecture seule, sans compte).
 * documentation « Published-Data API » de Chess.com
 *
 * Contraintes vérifiées par l'agent :
 *  - CORS ouvert, mais AUCUN en-tête personnalisé (le preflight les refuse).
 *  - Requêtes en SÉRIE (le parallèle déclenche des 429).
 *  - Archives mensuelles : on remonte les mois jusqu'à avoir assez de parties.
 */

import { t } from "../i18n/index.js";

const API = "https://api.chess.com/pub/player";
const USER_RE = /^[A-Za-z0-9_-]{2,40}$/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Annulation de l'appelant + délai maximal de 30 s : une API muette ne doit pas bloquer l'écran. */
const withTimeout = (signal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000));
/** Nombre fini ou null (une valeur d'API absurde ne doit pas produire NaN dans les graphiques). */
const num = (v) => (Number.isFinite(v) ? v : null);
/** Nom de joueur : une chaîne, sinon « ? » (jamais « [object Object] »). */
const name = (v) => (typeof v === "string" && v ? v.slice(0, 40) : "?");

/** GET JSON avec un réessai après une pause si Chess.com répond 429. */
async function getJson(url, { signal, retries = 2 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { signal: withTimeout(signal) });
    } catch (e) {
      if (e.name === "TimeoutError") throw new Error(t("Chess.com ne répond pas (délai dépassé)."));
      throw e;
    }
    if (res.status === 429 && attempt < retries) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    if (res.status === 404) throw new Error(t("Joueur introuvable sur Chess.com."));
    if (!res.ok) throw new Error(t("Chess.com indisponible (HTTP {status}).", { status: res.status }));
    return res.json();
  }
}

/**
 * @typedef {Object} RemoteGame
 * @property {string} pgn
 * @property {string} white
 * @property {string} black
 * @property {number|null} whiteElo
 * @property {number|null} blackElo
 * @property {"win"|"loss"|"draw"} result   du point de vue du joueur cherché
 * @property {string} timeClass             bullet, blitz, rapid, daily…
 * @property {Date} date
 * @property {string} url
 * @property {"w"|"b"} color               couleur du joueur cherché
 * @property {number|null} myRating
 * @property {string} termination           checkmated, resigned, timeout, agreed…
 */

/**
 * Récupère les `limit` dernières parties standard d'un joueur.
 * @returns {Promise<RemoteGame[]>}
 */
export async function fetchChessComGames(username, { limit = 100, signal } = {}) {
  const user = username.trim();
  if (!USER_RE.test(user)) throw new Error(t("Pseudo invalide."));
  const lower = user.toLowerCase();

  const { archives = [] } = await getJson(`${API}/${encodeURIComponent(lower)}/games/archives`, { signal });
  if (!archives.length) return [];

  const games = [];
  // Du mois le plus récent au plus ancien, au plus 6 mois.
  for (const monthUrl of archives.slice(-6).reverse()) {
    // On ne suit que des adresses du bon joueur sur api.chess.com : une réponse piégée ne peut pas rediriger les requêtes.
    if (typeof monthUrl !== "string" || !monthUrl.startsWith(`${API}/${encodeURIComponent(lower)}/games/`)) continue;
    const { games: monthGames = [] } = await getJson(monthUrl, { signal });
    for (const g of monthGames.reverse()) {
      // On ignore les variantes (Chess960…) et les parties sans PGN.
      if (g.rules !== "chess" || !g.pgn) continue;
      const isWhite = String(g.white?.username).toLowerCase() === lower;
      const me = isWhite ? g.white : g.black;
      games.push({
        pgn: g.pgn,
        color: isWhite ? "w" : "b",
        myRating: num(me?.rating),
        termination: me?.result === "win" ? (isWhite ? g.black : g.white)?.result : me?.result,
        white: name(g.white?.username),
        black: name(g.black?.username),
        whiteElo: num(g.white?.rating),
        blackElo: num(g.black?.rating),
        result: me?.result === "win" ? "win" : DRAWS.has(me?.result) ? "draw" : "loss",
        timeClass: String(g.time_class ?? ""),
        date: new Date(num(g.end_time) > 0 && g.end_time < 4.1e9 ? g.end_time * 1000 : 0),
        url: g.url ?? "",
        platformAccuracy: g.accuracies ?? null, // précision « CAPS » de Chess.com, à titre indicatif
      });
      if (games.length >= limit) return games;
    }
  }
  return games;
}

const DRAWS = new Set(["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"]);
