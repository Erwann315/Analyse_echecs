/**
 * Import Lichess via l'API publique d'export (flux NDJSON, une partie par ligne).
 * https://lichess.org/api#tag/Games/operation/apiGamesUser
 *
 * Une seule requête à la fois ; en cas de 429, Lichess demande d'attendre 1 min.
 */

import { lookup } from "../utils/validate.js";
import { t } from "../i18n/index.js";

const USER_RE = /^[A-Za-z0-9_-]{2,30}$/;

/** Réponse de l'API = donnée non fiable : nom court et texte, classement entier plausible. */
const playerName = (p) =>
  typeof p?.user?.name === "string" ? p.user.name.slice(0, 40) : Number.isInteger(p?.aiLevel) ? t("Stockfish niv. {niveau}", { niveau: p.aiLevel }) : "?";
const rating = (p) => (Number.isInteger(p?.rating) && p.rating > 0 && p.rating < 4000 ? p.rating : null);

/** @returns {Promise<import("./chesscom.js").RemoteGame[]>} */
export async function fetchLichessGames(username, { limit = 100, signal } = {}) {
  const user = username.trim();
  if (!USER_RE.test(user)) throw new Error(t("Pseudo invalide."));

  const params = new URLSearchParams({
    max: String(limit),
    pgnInJson: "true",
    clocks: "true",
    opening: "true",
    perfType: "ultraBullet,bullet,blitz,rapid,classical,correspondence",
  });
  const res = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?${params}`, {
    headers: { Accept: "application/x-ndjson" }, // en-tête « simple » : pas de preflight
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
  });
  if (res.status === 404) throw new Error(t("Joueur introuvable sur Lichess."));
  if (res.status === 429) throw new Error(t("Lichess limite les requêtes : réessayez dans une minute."));
  if (!res.ok) throw new Error(t("Lichess indisponible (HTTP {status}).", { status: res.status }));

  const text = await res.text();
  const lower = user.toLowerCase();
  const games = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let g;
    try {
      g = JSON.parse(line);
    } catch {
      continue;
    }
    if (g.variant !== "standard" || !g.pgn) continue;
    const w = g.players?.white;
    const b = g.players?.black;
    const isWhite = w?.user?.name?.toLowerCase() === lower;
    const myColor = isWhite ? "white" : "black";
    games.push({
      pgn: g.pgn,
      color: isWhite ? "w" : "b",
      myRating: rating(isWhite ? w : b),
      termination: lookup(LICHESS_STATUS, g.status),
      white: playerName(w),
      black: playerName(b),
      whiteElo: rating(w),
      blackElo: rating(b),
      result: !g.winner ? "draw" : g.winner === myColor ? "win" : "loss",
      timeClass: typeof g.speed === "string" ? g.speed.slice(0, 20) : "",
      date: new Date(Number.isFinite(g.createdAt) && g.createdAt > 0 && g.createdAt < 4.1e12 ? g.createdAt : 0),
      url: `https://lichess.org/${g.id}`,
      platformAccuracy: null,
    });
  }
  return games.slice(0, limit);
}

/** Statuts Lichess → vocabulaire commun (aligné sur Chess.com). */
const LICHESS_STATUS = { mate: "checkmated", resign: "resigned", outoftime: "timeout", draw: "agreed", stalemate: "stalemate", timeout: "abandoned", noStart: "abandoned" };
