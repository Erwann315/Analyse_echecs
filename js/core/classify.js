/**
 * Classification des coups — fonctions PURES.
 *
 * Modèle : UNE catégorie principale + des ÉTIQUETTES complémentaires
 * (ex. « Gaffe » + « occasion manquée »), comme l'a recommandé l'agent critique.
 *
 * Seuils (perte de % de gain du joueur), alignés sur Lichess :
 *   Meilleur  : coup n°1 du moteur, ou perte < 0,5
 *   Excellent : < 2      Bon : < 5
 *   Imprécision : 5–10   Erreur : 10–15   Gaffe : ≥ 15
 */
import { Chess } from "../../vendor/chess.js";
import { playUci, PIECE_VALUE as VALUE } from "./game.js";
import { isEnPrise } from "./tactics.js";
import { t } from "../i18n/index.js";

export const THRESHOLDS = { best: 0.5, excellent: 2, good: 5, inaccuracy: 10, mistake: 15 };

/** Métadonnées d'affichage de chaque catégorie. */
export const CATEGORIES = {
  brilliant:  { label: t("Brillant"),     symbol: "!!", nag: "$3" },
  great:      { label: t("Coup unique"),  symbol: "!",  nag: "$1" },
  best:       { label: t("Meilleur"),     symbol: "★",  nag: "" },
  excellent:  { label: t("Excellent"),    symbol: "✓",  nag: "" },
  good:       { label: t("Bon"),          symbol: "·",  nag: "" },
  book:       { label: t("Théorique"),    symbol: "≡",  nag: "" },
  forced:     { label: t("Forcé"),        symbol: "□",  nag: "$7" },
  inaccuracy: { label: t("Imprécision"),  symbol: "?!", nag: "$6" },
  mistake:    { label: t("Erreur"),       symbol: "?",  nag: "$2" },
  blunder:    { label: t("Gaffe"),        symbol: "??", nag: "$4" },
};

/** Ordre d'affichage dans les tableaux récapitulatifs. */
export const CATEGORY_ORDER = ["brilliant", "great", "best", "excellent", "good", "book", "forced", "inaccuracy", "mistake", "blunder"];

export const TAGS = {
  miss: t("Occasion manquée"),
  "mate-missed": t("Mat manqué"),
};

/**
 * @param {Object} p
 * @param {number} p.winBefore      % de gain du joueur avant son coup
 * @param {number} p.winAfter       % de gain du joueur après son coup
 * @param {boolean} p.isBest        coup joué = coup n°1 du moteur
 * @param {number|null} p.secondWin % de gain du joueur avec le 2e meilleur coup (MultiPV 2)
 * @param {number|null} p.mateBefore mat pour le joueur avant (N>0) / contre lui (N<0)
 * @param {number|null} p.mateAfter  idem après le coup
 * @param {number} p.legalCount     nombre de coups légaux
 * @param {boolean} p.isBook
 * @param {boolean} p.isSacrifice
 * @param {number} p.prevOpponentLoss perte de l'adversaire au coup précédent
 * @returns {{category: string, tags: string[], loss: number}}
 */
export function classifyMove(p) {
  const tags = [];
  if (p.legalCount === 1) return { category: "forced", tags, loss: 0 };
  if (p.isBook) return { category: "book", tags, loss: 0 };

  // Le coup du moteur ne perd rien, et une perte négative (bruit de profondeur) vaut 0.
  const loss = p.isBest ? 0 : Math.max(0, p.winBefore - p.winAfter);

  // Mats : le win% sature à 100, il faut un traitement dédié.
  const hadMate = p.mateBefore != null && p.mateBefore > 0;
  const keepsMate = p.mateAfter != null && p.mateAfter > 0;
  if (hadMate && keepsMate) {
    return { category: p.isBest ? "best" : "excellent", tags, loss };
  }
  if (hadMate && !keepsMate) tags.push("mate-missed");

  let category;
  if (loss < THRESHOLDS.best) category = "best";
  else if (loss < THRESHOLDS.excellent) category = "excellent";
  else if (loss < THRESHOLDS.good) category = "good";
  else if (loss < THRESHOLDS.inaccuracy) category = "inaccuracy";
  else if (loss < THRESHOLDS.mistake) category = "mistake";
  else category = "blunder";

  // Mat manqué : jamais « bon ». Si la position reste écrasante (≥ 95 %), ce n'est
  // pas une gaffe non plus : une imprécision avec l'étiquette « Mat manqué ».
  if (tags.includes("mate-missed")) {
    const soft = ["best", "excellent", "good"].includes(category);
    if (soft || (p.winAfter >= 95 && ["mistake", "blunder"].includes(category))) category = "inaccuracy";
  }

  // Coup unique : le meilleur coup, et le 2e choix aurait coûté très cher.
  // (Une reprise obligatoire n'est pas un « coup unique » : le 2e choix perd évidemment une pièce.)
  if (p.isBest && !p.isRecapture && p.secondWin != null && p.winBefore - p.secondWin >= 15 && p.winAfter >= 30 && p.winAfter <= 97) {
    category = "great";
  }

  // Brillant : sacrifice sain, dans une position qui n'était pas déjà gagnée.
  if (p.isSacrifice && loss < THRESHOLDS.excellent && p.winBefore <= 85 && p.winAfter >= 45) {
    category = "brilliant";
  }

  // Occasion manquée : l'adversaire venait de gaffer et on lui rend l'avantage.
  if (p.prevOpponentLoss >= 15 && loss >= 10) tags.push("miss");

  return { category, tags, loss };
}

/* ─────────────────── Détection de sacrifice ─────────────────── */

/** Bilan matériel (Blancs − Noirs) d'une FEN. */
export function materialBalance(fen) {
  let bal = 0;
  for (const ch of fen.split(" ")[0]) {
    const lower = ch.toLowerCase();
    if (VALUE[lower] == null) continue;
    bal += ch === lower ? -VALUE[lower] : VALUE[lower];
  }
  return bal;
}

/**
 * Un coup est un sacrifice si :
 *  (a) la pièce jouée (≥ cavalier) reste « en prise » sur sa case d'arrivée
 *      ET l'échange immédiat y fait perdre au moins 2 points nets
 *      (pièce perdue − pièce prise − pièce reprise si la case est défendue) ;
 *  OU
 *  (b) en suivant la meilleure défense (PV) jusqu'au calme, le joueur
 *      finit avec ≥ 2 points de matériel en moins qu'AVANT son coup.
 * Une prise suivie d'une reprise à égalité (Fxf3 Dxf3) n'est donc pas un sacrifice.
 *
 * @param {import("./game.js").Ply} ply
 * @param {string[]} pvAfter  variante principale (UCI) depuis fenAfter
 */
export function detectSacrifice(ply, pvAfter = []) {
  if (ply.promotion) return false;
  const sign = ply.color === "w" ? 1 : -1;
  const opp = ply.color === "w" ? "b" : "w";
  const movedValue = VALUE[ply.piece];
  const capturedValue = ply.captured ? VALUE[ply.captured] : 0;

  try {
    const c = new Chess(ply.fenAfter);

    // (a) pièce en prise sur sa case d'arrivée, avec perte nette
    if (movedValue >= 3 && isEnPrise(c, ply.to, ply.color)) {
      const defended = c.attackers(ply.to, ply.color).length > 0;
      // Le roi ne peut pas prendre une pièce défendue : on ne le compte pas comme attaquant ici.
      const takers = c.attackers(ply.to, opp).filter((sq) => c.get(sq).type !== "k");
      const cheapest = takers.length ? Math.min(...takers.map((sq) => VALUE[c.get(sq).type])) : 0;
      const net = capturedValue - movedValue + (defended ? cheapest : 0);
      // net = −1 : une pièce contre deux pions (ex. Cxb5 cxb5) est déjà un vrai sacrifice ;
      // net = 0 serait un simple échange.
      if (net <= -1) return true;
    }

    // (b) bilan matériel au bout de la variante principale
    const before = materialBalance(ply.fenBefore) * sign;
    for (let i = 0; i < Math.min(pvAfter.length, 8); i++) {
      const m = playUci(c, pvAfter[i]);
      if (!m) break;
      if (i >= 3 && !m.captured) break; // position calme atteinte
    }
    const after = materialBalance(c.fen()) * sign;
    return before - after >= 2;
  } catch {
    return false;
  }
}
