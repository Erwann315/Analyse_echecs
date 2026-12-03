/**
 * Choix des « moments critiques » du mode « À vous de jouer ».
 * Fonction PURE (ni DOM, ni moteur) : elle lit une partie analysée et décide où s'arrêter.
 *
 * Trois sortes de moments, parmi les coups du joueur :
 *   - « fix »  : une erreur ou une gaffe → saura-t-il trouver le bon coup ?
 *   - « find » : un coup brillant ou unique → saura-t-il le retrouver ?
 *   - « soft » : une imprécision, seulement pour compléter quand il y a moins de 3 moments.
 */
import { winPercent, winFor } from "../core/evaluation.js";

const KIND = { mistake: "fix", blunder: "fix", brilliant: "find", great: "find", inaccuracy: "soft" };

/**
 * @param {import("../core/game.js").GameRecord} game
 * @param {import("../core/analyzer.js").Analysis} analysis
 * @param {"w"|"b"} color   camp du joueur
 * @param {number} [max]    nombre maximum de moments
 * @returns {Moment[]} dans l'ordre de la partie
 *
 * @typedef {Object} Moment
 * @property {number} index         indice du demi-coup dans game.plies
 * @property {"fix"|"find"|"soft"} kind
 * @property {string} fen           position AVANT le coup (le joueur doit jouer)
 * @property {string[]} solutions   coups UCI acceptés
 * @property {string} bestUci
 * @property {string|null} bestSan
 * @property {string[]} bestPvSan
 * @property {string} playedUci
 * @property {string} playedSan
 * @property {string} category      catégorie du coup réellement joué
 * @property {{motif:string,text:string}[]} explanations
 * @property {number} moveNumber
 * @property {number} weight
 * @property {boolean} mateMissed   le joueur avait un mat forcé et ne l'a pas joué
 */
export function pickMoments(game, analysis, color, max = 5) {
  const all = [];
  game.plies.forEach((ply, index) => {
    const pa = analysis.plies[index];
    const kind = KIND[pa?.category];
    if (ply.color !== color || !kind || !pa.bestUci) return;
    // Un mat manqué est le moment le plus instructif. Sinon, une position déjà gagnée (> 90 %) ou déjà perdue (< 10 %)
    // n'apprend rien : l'écart entre les coups y est sans importance.
    const mateMissed = pa.tags?.includes("mate-missed");
    if (!mateMissed && (pa.winBefore > 90 || pa.winBefore < 10)) return;

    // Solutions acceptées : le meilleur coup, une alternative quasi équivalente (écart < 3 %),
    // et, pour un coup brillant ou unique, le coup joué lui-même.
    const solutions = [pa.bestUci];
    const lines = analysis.positions[index]?.lines ?? [];
    const second = lines[1]?.pv?.[0];
    if (second && lines[0] && Math.abs(winFor(winPercent(lines[0].ev), color) - winFor(winPercent(lines[1].ev), color)) < 3) solutions.push(second);
    if (kind === "find" && !solutions.includes(ply.uci)) solutions.push(ply.uci);

    all.push({
      index,
      kind,
      fen: ply.fenBefore,
      solutions,
      bestUci: pa.bestUci,
      bestSan: pa.bestSan,
      bestPvSan: pa.bestPvSan ?? [],
      playedUci: ply.uci,
      playedSan: ply.san,
      category: pa.category,
      explanations: pa.explanations ?? [],
      moveNumber: ply.moveNumber,
      // Les erreurs d'abord (les plus graves en tête), puis les coups à retrouver, puis les imprécisions.
      weight: mateMissed ? 200 : kind === "fix" ? 100 + pa.loss : kind === "find" ? 60 : pa.loss,
      mateMissed,
    });
  });

  const strong = all.filter((m) => m.kind !== "soft").sort((a, b) => b.weight - a.weight).slice(0, max);
  if (strong.length < 3) {
    const soft = all.filter((m) => m.kind === "soft").sort((a, b) => b.weight - a.weight);
    strong.push(...soft.slice(0, Math.min(3 - strong.length, max - strong.length)));
  }
  return strong.sort((a, b) => a.index - b.index);
}
