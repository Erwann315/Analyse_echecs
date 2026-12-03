/**
 * Import Lichess via l'API publique d'export (flux NDJSON, une partie par ligne).
 * https://lichess.org/api#tag/Games/operation/apiGamesUser
 *
 * Une seule requête à la fois ; en cas de 429, Lichess demande d'attendre 1 min.
 */

import { lookup } from "../utils/validate.js";

const USER_RE = /^[A-Za-z0-9_-]{2,30}$/;

/** @returns {Promise<import("./chesscom.js").RemoteGame[]>} */
export async function fetchLichessGames(username, { limit = 50, signal } = {}) {
  const user = username.trim();
  if (!USER_RE.test(user)) throw new Error("Pseudo invalide.");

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
  if (res.status === 404) throw new Error("Joueur introuvable sur Lichess.");
  if (res.status === 429) throw new Error("Lichess limite les requêtes : réessayez dans une minute.");
  if (!res.ok) throw new Error(`Lichess indisponible (HTTP ${res.status}).`);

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
      myRating: (isWhite ? w : b)?.rating ?? null,
      termination: lookup(LICHESS_STATUS, g.status),
      white: w?.user?.name ?? (w?.aiLevel ? `Stockfish niv. ${w.aiLevel}` : "?"),
      black: b?.user?.name ?? (b?.aiLevel ? `Stockfish niv. ${b.aiLevel}` : "?"),
      whiteElo: w?.rating ?? null,
      blackElo: b?.rating ?? null,
      result: !g.winner ? "draw" : g.winner === myColor ? "win" : "loss",
      timeClass: g.speed ?? "",
      date: new Date(Number.isFinite(g.createdAt) && g.createdAt > 0 && g.createdAt < 4.1e12 ? g.createdAt : 0),
      url: `https://lichess.org/${g.id}`,
      platformAccuracy: null,
    });
  }
  return games.slice(0, limit);
}

/** Statuts Lichess → vocabulaire commun (aligné sur Chess.com). */
const LICHESS_STATUS = { mate: "checkmated", resign: "resigned", outoftime: "timeout", draw: "agreed", stalemate: "stalemate", timeout: "abandoned", noStart: "abandoned" };
