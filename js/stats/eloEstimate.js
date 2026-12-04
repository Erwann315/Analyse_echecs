/**
 * Elo estimé — volontairement HONNÊTE.
 *
 * L'agent vérificateur l'a confirmé : il n'existe AUCUNE formule validée
 * qui transforme la précision d'une partie en Elo (corrélation très
 * faible sur une seule partie). On combine donc trois indices et on
 * affiche toujours une FOURCHETTE et un niveau de confiance :
 *
 *   1. la précision (courbe indicative, calibrable plus tard sur des données réelles) ;
 *   2. la performance : classement adverse ± résultat ;
 *   3. le classement réel du joueur, s'il est connu (« a priori »).
 *
 * Sur N parties, la marge d'erreur se resserre en 1/√N.
 */

import { t } from "../i18n/index.js";

// Points de passage indicatifs précision (style Lichess) → Elo.
const CURVE = [
  [40, 400], [50, 650], [60, 950], [70, 1300], [78, 1600], [84, 1900], [89, 2200], [93, 2500], [97, 2850],
];

export function eloFromAccuracy(acc) {
  if (acc == null) return null;
  if (acc <= CURVE[0][0]) return CURVE[0][1];
  for (let k = 1; k < CURVE.length; k++) {
    const [a0, e0] = CURVE[k - 1];
    const [a1, e1] = CURVE[k];
    if (acc <= a1) return e0 + ((acc - a0) / (a1 - a0)) * (e1 - e0);
  }
  return CURVE.at(-1)[1];
}

/**
 * @param {{accuracy:number|null, rating:number|null, opponentRating:number|null, result:string|null}[]} games
 * @returns {{value:number, low:number, high:number, confidence:"faible"|"moyenne"|"bonne", basis:string[]}|null}
 */
export function estimateElo(games) {
  // Une précision n'a de sens que sur assez de coups (100 % sur 1 coup ≠ 2850 Elo).
  const valid = games.filter((g) => g.accuracy != null && (g.moves ?? 99) >= 10);
  if (!valid.length) return null;

  const parts = [];
  const accElo = valid.reduce((s, g) => s + eloFromAccuracy(g.accuracy), 0) / valid.length;
  parts.push({ v: accElo, w: 0.5, label: t("précision") });

  const perfs = valid.filter((g) => g.opponentRating && g.result).map((g) => g.opponentRating + { win: 400, draw: 0, loss: -400 }[g.result]);
  if (perfs.length) parts.push({ v: perfs.reduce((a, b) => a + b, 0) / perfs.length, w: 0.25, label: t("performance") });

  const ratings = valid.filter((g) => g.rating).map((g) => g.rating);
  if (ratings.length) parts.push({ v: ratings.reduce((a, b) => a + b, 0) / ratings.length, w: 0.25, label: t("classement réel") });

  const wsum = parts.reduce((s, p) => s + p.w, 0);
  const value = Math.round(parts.reduce((s, p) => s + p.v * p.w, 0) / wsum / 10) * 10;
  const margin = Math.round(Math.max(80, 350 / Math.sqrt(valid.length)) / 10) * 10;
  return {
    value,
    low: Math.max(100, value - margin),
    high: value + margin,
    confidence: valid.length >= 20 ? t("bonne") : valid.length >= 5 ? t("moyenne") : t("faible"),
    basis: parts.map((p) => p.label),
    games: valid.length,
  };
}
