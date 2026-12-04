/**
 * Orchestrateur : GameRecord → Analysis.
 *
 * Optimisation « N+1 » : une partie de N demi-coups contient N+1 positions.
 * On analyse chaque POSITION une seule fois ; l'éval « après » le coup i
 * est l'éval « avant » le coup i+1. Deux fois moins de calcul qu'une
 * analyse coup par coup naïve.
 *
 * Chaque position est mise en cache (IndexedDB) : ré-ouvrir une partie,
 * ou analyser une partie qui partage l'ouverture, est quasi instantané.
 */
import { Chess } from "../../vendor/chess.js";
import { engine } from "./engine.js";
import { winPercent, winFor, moveAccuracy, gameAccuracy, evalToCp } from "./evaluation.js";
import { classifyMove, detectSacrifice } from "./classify.js";
import { explainMove } from "./tactics.js";
import { detectBook, epd } from "./openings.js";
import { pvToSan } from "./game.js";
import { cacheGet, cachePut } from "../utils/storage.js";
import { isUci } from "../utils/validate.js";
import { t } from "../i18n/index.js";

export const DEPTHS = { express: 8, fast: 10, standard: 14, deep: 18 };
const MULTIPV = 2; // 2 meilleures lignes : nécessaire pour repérer les « coups uniques » et les coups équivalents
const MULTIPV_EXPRESS = 1; // mode express : une seule ligne, pas de « coup unique » (la catégorie n'est jamais attribuée)

/**
 * @typedef {{cp: number|null, mate: number|null, winner?: "w"|"b"|null}} Eval  (point de vue des Blancs)
 * @typedef {{ev: Eval, pv: string[]}} Line
 * @typedef {{eval: Eval, win: number, lines: Line[], best: string|null}} PositionInfo
 *
 * @typedef {Object} PlyAnalysis
 * @property {string} category
 * @property {string[]} tags
 * @property {number} loss          perte de % de gain
 * @property {number} cpLoss        perte en centipions (pour l'ACPL)
 * @property {number} accuracy
 * @property {number} winBefore     % de gain du joueur avant
 * @property {number} winAfter
 * @property {Eval} evalAfter       (Blancs)
 * @property {string|null} bestUci
 * @property {string|null} bestSan
 * @property {string[]} bestPvSan
 * @property {number} timeSpent
 * @property {{motif:string,text:string}[]} explanations
 *
 * @typedef {Object} Analysis
 * @property {string} gameId
 * @property {number} depth
 * @property {PositionInfo[]} positions
 * @property {PlyAnalysis[]} plies
 * @property {{w:number|null,b:number|null}} accuracy
 * @property {{w:number,b:number}} acpl
 * @property {{w:Record<string,number>, b:Record<string,number>}} counts
 * @property {{eco:string,name:string}|null} opening
 * @property {number} durationMs
 */

/**
 * Valide des lignes d'analyse relues du cache : tableau de 1 à 3 lignes { ev: {cp, mate}, pv: [coups UCI] }.
 * Renvoie une copie PROPRE, ou null si quoi que ce soit est invalide (on recalcule alors avec le moteur).
 * Sans cela, une entrée empoisonnée faisait planter l'analyse à chaque fois (ou propageait des NaN).
 */
export function cleanLines(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 3) return null;
  const out = [];
  for (const l of raw) {
    const ev = l?.ev;
    if (!ev || typeof ev !== "object" || !Array.isArray(l.pv) || l.pv.length > 80) return null;
    const cp = ev.cp ?? null, mate = ev.mate ?? null;
    if (cp !== null && !(Number.isFinite(cp) && Math.abs(cp) <= 100_000)) return null;
    if (mate !== null && !(Number.isInteger(mate) && Math.abs(mate) <= 500)) return null;
    if (cp === null && mate === null) return null;
    if (!l.pv.every(isUci)) return null;
    out.push({ ev: { cp, mate }, pv: [...l.pv] });
  }
  return out;
}

/** Éval d'une position terminale (mat, pat, nulle) sans moteur. */
function terminalEval(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) return { cp: null, mate: 0, winner: c.turn() === "w" ? "b" : "w" };
  if (c.isGameOver()) return { cp: 0, mate: null };
  return null;
}

/** Ramène les lignes UCI (point de vue du trait) au point de vue des Blancs. */
function toWhitePov(result, sideToMove) {
  const sign = sideToMove === "w" ? 1 : -1;
  return result.lines.map((l) => ({
    ev: { cp: l.cp != null ? l.cp * sign : null, mate: l.mate != null ? l.mate * sign : null },
    pv: l.pv,
  }));
}

/** Mat « du point de vue du joueur » : >0 s'il mate, <0 s'il est maté. */
function mateFor(ev, color) {
  if (ev.mate == null) return null;
  if (ev.mate === 0) return ev.winner === color ? 0.5 : -0.5;
  return color === "w" ? ev.mate : -ev.mate;
}

/** evalToCp gère aussi les positions de mat terminales. */
function cpOf(ev) {
  if (ev.mate === 0) return ev.winner === "w" ? 1000 : -1000;
  return evalToCp(ev);
}
function winOf(ev) {
  if (ev.mate === 0) return ev.winner === "w" ? 100 : 0;
  return winPercent(ev);
}

/**
 * Analyse une partie complète.
 * @param {import("./game.js").GameRecord} game
 * @param {{depthKey?: string, signal?: AbortSignal, onProgress?: (done:number,total:number,info:string)=>void}} opts
 * @returns {Promise<Analysis>}
 */
export async function analyzeGame(game, { depthKey = "standard", signal, onProgress } = {}) {
  const t0 = performance.now();
  const depth = Object.hasOwn(DEPTHS, depthKey) ? DEPTHS[depthKey] : DEPTHS.standard;
  const multipv = depthKey === "express" ? MULTIPV_EXPRESS : MULTIPV;
  const fens = [game.startFen, ...game.plies.map((p) => p.fenAfter)];
  const total = fens.length;

  const abort = () => engine.cancel(signal);
  signal?.addEventListener("abort", abort, { once: true });

  try {
    onProgress?.(0, total, t("Chargement du moteur et des ouvertures…"));
    const [{ isBook, opening }] = await Promise.all([detectBook(game.plies), engine.init()]);

    /** @type {PositionInfo[]} */
    const positions = [];
    const seen = new Map(); // EPD → nombre d'apparitions (détection des répétitions)
    const aborted = () => {
      if (signal?.aborted) throw new DOMException(t("Analyse annulée"), "AbortError");
    };
    for (let i = 0; i < total; i++) {
      aborted();
      const fen = fens[i];
      const key0 = epd(fen);
      const repeated = (seen.get(key0) ?? 0) > 0;
      seen.set(key0, (seen.get(key0) ?? 0) + 1);
      const term = terminalEval(fen);
      let info;
      if (term) {
        info = { eval: term, lines: [{ ev: term, pv: [] }], best: null };
      } else {
        const key = `${key0}|d${depth}|m${multipv}`;
        // Une position RÉPÉTÉE peut mener à la nulle : son éval dépend de l'historique,
        // le cache (indexé sur la seule position) ne s'applique donc pas.
        // Le cache vit dans le navigateur : on le traite comme NON FIABLE (un script tiers a pu y écrire n'importe quoi).
        // Idem près de la règle des 50 coups : l'éval dépend du compteur, absent de la clé (sinon un lien piégé empoisonne le cache).
        const noCache = repeated || Number(fen.split(" ")[4]) >= 50;
        let lines = noCache ? null : cleanLines(await cacheGet(key));
        aborted(); // l'annulation a pu arriver pendant la lecture du cache
        if (!lines) {
          // On transmet l'historique des coups : Stockfish voit ainsi les répétitions.
          const moves = game.plies.slice(0, i).map((p) => p.uci);
          const res = await engine.analyse(game.startFen, { moves, depth, multipv, owner: signal });
          lines = toWhitePov(res, fen.split(" ")[1]);
          if (!lines.length && res.bestmove) lines = [{ ev: { cp: 0, mate: null }, pv: [res.bestmove] }];
          if (!noCache) cachePut(key, lines);
        }
        info = { eval: lines[0]?.ev ?? { cp: 0, mate: null }, lines, best: lines[0]?.pv[0] ?? null };
      }
      info.win = winOf(info.eval);
      positions.push(info);
      onProgress?.(i + 1, total, t("Position {i} / {n} · profondeur {d}", { i: i + 1, n: total, d: depth }));
    }

    /** @type {PlyAnalysis[]} */
    const plies = [];
    let prevLoss = 0;
    for (let i = 0; i < game.plies.length; i++) {
      const ply = game.plies[i];
      const before = positions[i];
      const after = positions[i + 1];
      const color = ply.color;
      const winBefore = winFor(before.win, color);
      const winAfter = winFor(after.win, color);
      const isBest = before.best === ply.uci;
      const second = before.lines[1];
      const secondWin = second ? winFor(winOf(second.ev), color) : null;
      const legalCount = new Chess(ply.fenBefore).moves().length;
      const rawLoss = isBest ? 0 : Math.max(0, winBefore - winAfter);
      const isSacrifice = rawLoss < 2 && !isBook[i] ? detectSacrifice(ply, after.lines[0]?.pv) : false;

      const { category, tags, loss } = classifyMove({
        winBefore,
        winAfter,
        isBest,
        secondWin,
        mateBefore: mateFor(before.eval, color),
        mateAfter: mateFor(after.eval, color),
        legalCount,
        isBook: isBook[i],
        isRecapture: Boolean(ply.captured) && i > 0 && game.plies[i - 1].to === ply.to,
        isSacrifice,
        prevOpponentLoss: prevLoss,
      });

      const sign = color === "w" ? 1 : -1;
      const cpLoss = isBest ? 0 : Math.max(0, (cpOf(before.eval) - cpOf(after.eval)) * sign);
      const bestPvSan = before.best ? pvToSan(ply.fenBefore, before.lines[0].pv, 6) : [];

      const pa = {
        category,
        tags,
        loss,
        cpLoss,
        accuracy: isBest ? 100 : moveAccuracy(winBefore, winAfter),
        winBefore,
        winAfter,
        evalAfter: after.eval,
        bestUci: before.best,
        bestSan: bestPvSan[0] ?? null,
        bestPvSan,
        timeSpent: ply.timeSpent,
      };
      // Le « pourquoi » : motifs tactiques trouvés dans la réfutation adverse.
      pa.explanations = explainMove(ply, pa, after.lines[0]?.pv ?? [], after.eval, before.lines[0]?.pv ?? []);
      plies.push(pa);
      prevLoss = loss;
    }

    return {
      gameId: game.id,
      depth,
      positions,
      plies,
      ...summarize(game, positions, plies),
      opening: opening ?? (game.headers.ECO ? { eco: game.headers.ECO, name: game.headers.Opening || "" } : null),
      durationMs: performance.now() - t0,
    };
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}

/** Précision, ACPL et décompte des catégories pour chaque camp. */
function summarize(game, positions, plies) {
  const firstColor = game.plies[0].color;
  const accuracy = gameAccuracy(positions.map((p) => p.win), firstColor);
  const sums = { w: [0, 0], b: [0, 0] };
  const counts = { w: {}, b: {} };
  plies.forEach((pa, i) => {
    const c = game.plies[i].color;
    if (pa.category !== "book" && pa.category !== "forced") {
      sums[c][0] += Math.min(pa.cpLoss, 1000);
      sums[c][1] += 1;
    }
    counts[c][pa.category] = (counts[c][pa.category] || 0) + 1;
  });
  const acpl = {
    w: sums.w[1] ? Math.round(sums.w[0] / sums.w[1]) : 0,
    b: sums.b[1] ? Math.round(sums.b[0] / sums.b[1]) : 0,
  };
  return { accuracy, acpl, counts };
}
