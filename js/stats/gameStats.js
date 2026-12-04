/**
 * Statistiques d'UNE partie, du point de vue d'un joueur (couleur).
 * Fonctions pures : (game, analysis, color) → objet de stats.
 */
import { t } from "../i18n/index.js";

const GOOD = new Set(["brilliant", "great", "best", "excellent", "book", "forced"]);
const ERRORS = new Set(["mistake", "blunder"]);
/** Catégories qui ne peuvent JAMAIS être présentées comme une perte. */
const NEVER_LOSS = new Set(["brilliant", "great", "best", "forced", "book"]);
const STANDOUT = new Set(["brilliant", "great"]);

export const PHASE_FR = { opening: t("Ouverture"), middlegame: t("Milieu de jeu"), endgame: t("Finale") };

/**
 * Phase d'une position, au matériel (méthode inspirée du « Divider » de Lichess) :
 *  - finale : ≤ 6 pièces (hors rois et pions) sur l'échiquier
 *  - milieu : ≤ 10 pièces, ou rangées arrière dégarnies, ou après le 15e coup
 */
export function phaseOf(fen, plyIndex) {
  const board = fen.split(" ")[0];
  const pieces = (board.match(/[nbrqNBRQ]/g) || []).length;
  if (pieces <= 6) return "endgame";
  const rows = board.split("/");
  const backrank = (rows[0].match(/[nbrq]/g) || []).length + (rows[7].match(/[NBRQ]/g) || []).length;
  if (pieces <= 10 || backrank <= 6 || plyIndex >= 30) return "middlegame";
  return "opening";
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * @param {import("../core/game.js").GameRecord} game
 * @param {import("../core/analyzer.js").Analysis} analysis
 * @param {"w"|"b"} color
 */
export function computeGameStats(game, analysis, color) {
  const mine = [];
  game.plies.forEach((p, i) => {
    if (p.color === color) mine.push({ ply: p, pa: analysis.plies[i], i, phase: phaseOf(p.fenBefore, i) });
  });

  // ── Phases ──
  const byPhase = {};
  for (const ph of ["opening", "middlegame", "endgame"]) {
    const list = mine.filter((m) => m.phase === ph && m.pa.category !== "book" && m.pa.category !== "forced");
    byPhase[ph] = {
      moves: list.length,
      accuracy: list.length >= 4 ? mean(list.map((m) => m.pa.accuracy)) : null,
      errors: list.filter((m) => ERRORS.has(m.pa.category)).length,
    };
  }

  // ── Catégories, motifs, pièces fautives ──
  const counts = { ...analysis.counts[color] };
  const motifs = {};
  const errorPieces = {};
  for (const m of mine) {
    for (const e of m.pa.explanations || []) motifs[e.motif] = (motifs[e.motif] || 0) + 1;
    if (ERRORS.has(m.pa.category)) errorPieces[m.ply.piece] = (errorPieces[m.ply.piece] || 0) + 1;
  }
  const misses = mine.filter((m) => m.pa.tags.includes("miss")).length;

  // ── Temps ──
  const timed = mine.filter((m) => m.ply.timeSpent != null);
  const initial = Number((game.headers.TimeControl || "").split("+")[0]) || null;
  const time = timed.length
    ? {
        avg: mean(timed.map((m) => m.ply.timeSpent)),
        avgOnErrors: mean(timed.filter((m) => ERRORS.has(m.pa.category)).map((m) => m.ply.timeSpent)),
        // Erreur en zeitnot : moins de 10 % du temps initial (ou < 30 s) à la pendule.
        zeitnotErrors: timed.filter((m) => ERRORS.has(m.pa.category) && m.ply.clock != null && m.ply.clock < Math.max(30, (initial || 0) * 0.1)).map((m) => m.i),
        // Erreur « trop rapide » : moins de 5 s dans une position où il fallait réfléchir.
        hastyErrors: timed.filter((m) => ERRORS.has(m.pa.category) && m.ply.timeSpent < 5).map((m) => m.i),
        longest: timed.reduce((a, m) => (m.ply.timeSpent > (a?.ply.timeSpent ?? -1) ? m : a), null)?.i ?? null,
        series: timed.map((m) => ({ i: m.i, t: m.ply.timeSpent, cat: m.pa.category })),
      }
    : null;

  // ── Moments clés (les deux camps) ──
  //  - négatifs : les coups qui perdent ≥ 10 % de chances de gain. On utilise
  //    pa.loss (et non winAfter − winBefore brut) : l'éval fluctue d'une position
  //    à l'autre (ex. entre deux mats), et le meilleur coup a une perte de 0 ;
  //  - positifs : les coups brillants ou uniques.
  //  delta < 0 = perte (en %), positive = true pour un coup remarquable.
  const swings = analysis.plies
    .map((pa, i) => {
      const p = game.plies[i];
      if (STANDOUT.has(pa.category)) return { i, delta: 0, positive: true, weight: 15, color: p.color };
      if (pa.bestUci === p.uci || NEVER_LOSS.has(pa.category) || pa.loss < 10) return null;
      return { i, delta: -pa.loss, positive: false, weight: pa.loss, color: p.color };
    })
    .filter(Boolean)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .sort((a, b) => a.i - b.i);

  // ── Avantage non converti ──
  const winsMine = analysis.positions.map((p) => (color === "w" ? p.win : 100 - p.win));
  const peak = Math.max(...winsMine);
  const peakAt = winsMine.indexOf(peak);
  const result = resultFor(game.headers.Result, color);
  const notConverted = peak >= 90 && result && result !== "win" ? { peak, at: peakAt } : null;

  // ── Plus longue série de bons coups ──
  let streak = 0, best = 0;
  for (const m of mine) {
    streak = GOOD.has(m.pa.category) ? streak + 1 : 0;
    best = Math.max(best, streak);
  }

  // ── Sortie de théorie ──
  const firstNonBook = mine.find((m) => m.pa.category !== "book");

  return {
    color,
    name: (color === "w" ? game.headers.White : game.headers.Black) || (color === "w" ? t("Blancs") : t("Noirs")),
    rating: Number(color === "w" ? game.headers.WhiteElo : game.headers.BlackElo) || null,
    opponentRating: Number(color === "w" ? game.headers.BlackElo : game.headers.WhiteElo) || null,
    result,
    moves: mine.length,
    accuracy: analysis.accuracy[color],
    acpl: analysis.acpl[color],
    counts,
    byPhase,
    motifs,
    errorPieces,
    misses,
    time,
    swings,
    notConverted,
    bestStreak: best,
    bookExitMove: firstNonBook ? firstNonBook.ply.moveNumber : null,
    errorPlies: mine.filter((m) => ERRORS.has(m.pa.category)).map((m) => m.i),
    blunderPlies: mine.filter((m) => m.pa.category === "blunder").map((m) => m.i),
    brilliantPlies: mine.filter((m) => m.pa.category === "brilliant" || m.pa.category === "great").map((m) => m.i),
  };
}

export function resultFor(res, color) {
  if (res === "1/2-1/2") return "draw";
  if (res === "1-0") return color === "w" ? "win" : "loss";
  if (res === "0-1") return color === "b" ? "win" : "loss";
  return null;
}
