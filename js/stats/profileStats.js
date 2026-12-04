/**
 * Statistiques de PROFIL (plusieurs parties), calculées SANS moteur :
 * uniquement à partir des métadonnées des parties (résultat, couleur,
 * cadence, ouverture, date, classement). Instantané, même sur 50 parties.
 */

import { lookup } from "../utils/validate.js";
import { t } from "../i18n/index.js";

const SCORE = { win: 1, draw: 0.5, loss: 0 };
export const TIME_CLASS_FR = { bullet: t("Bullet"), blitz: t("Blitz"), rapid: t("Rapide‖cadence"), daily: t("Différé"), classical: t("Classique‖cadence"), correspondence: t("Différé"), ultraBullet: t("Ultra-bullet") };
export const TERMINATION_FR = {
  checkmated: t("Mat"), resigned: t("Abandon"), timeout: t("Temps"), abandoned: t("Partie abandonnée"),
  agreed: t("Nulle d'un commun accord"), repetition: t("Répétition"), stalemate: t("Pat"), insufficient: t("Matériel insuffisant"),
  "50move": t("Règle des 50 coups"), timevsinsufficient: t("Temps vs matériel insuffisant"),
  aborted: t("Partie annulée"),
  // Fins propres aux variantes de Chess.com : regroupées sous un libellé générique.
  kingofthehill: t("Autre"), threecheck: t("Autre"), bughousepartnerlose: t("Autre"), lose: t("Autre"),
};

function tally(list) {
  const t = { n: list.length, win: 0, draw: 0, loss: 0 };
  for (const g of list) t[g.result]++;
  t.score = t.n ? (100 * list.reduce((s, g) => s + SCORE[g.result], 0)) / t.n : null;
  return t;
}

function groupBy(list, key) {
  const m = new Map();
  for (const g of list) {
    const k = key(g);
    if (k == null) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(g);
  }
  return m;
}

const APOSTROPHE = { Queens: "Queen's", Kings: "King's" };

/** Nom d'ouverture lisible depuis le PGN (Chess.com : ECOUrl ; Lichess : Opening). */
export function openingOf(pgn) {
  const opening = /\[Opening "([^"]+)"\]/.exec(pgn)?.[1];
  if (opening) return opening.split(":")[0].trim();
  const url = /\[ECOUrl "[^"]*?\/openings\/([^"\/]+)"\]/.exec(pgn)?.[1];
  if (!url) return null;
  // « Sicilian-Defense-Najdorf-Variation-6.Be3 » → « Sicilian Defense »
  // L'URL perd les apostrophes (« Queens-Pawn-Opening ») : on les restaure.
  const words = url.split("-").filter((w) => !/\d/.test(w)).map((w) => APOSTROPHE[w] ?? w);
  const cut = words.findIndex((w) => /^(Variation|Attack|Gambit|Line|System)$/.test(w));
  return words.slice(0, cut > 1 ? Math.min(cut, 4) : Math.min(words.length, 3)).join(" ");
}

/** @param {import("../import/chesscom.js").RemoteGame[]} games */
export function computeProfileStats(games) {
  const sorted = [...games].sort((a, b) => a.date - b.date);

  // Séries et « tilt » : performance juste après une défaite (< 30 min).
  let current = { type: null, n: 0 };
  const afterLoss = [];
  sorted.forEach((g, i) => {
    current = current.type === g.result ? { type: g.result, n: current.n + 1 } : { type: g.result, n: 1 };
    const prev = sorted[i - 1];
    if (prev && prev.result === "loss" && g.date - prev.date < 30 * 60 * 1000) afterLoss.push(g);
  });

  // Courbe de classement sur la cadence la plus jouée.
  const byTc = groupBy(sorted, (g) => g.timeClass);
  const mainTc = [...byTc.entries()].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null;
  const ratings = (byTc.get(mainTc) || []).filter((g) => g.myRating).map((g) => ({ date: g.date, rating: g.myRating }));

  const openings = [...groupBy(sorted, (g) => openingOf(g.pgn)).entries()]
    .map(([name, list]) => ({ name, ...tally(list), byColor: { w: tally(list.filter((g) => g.color === "w")), b: tally(list.filter((g) => g.color === "b")) } }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);

  const hours = [[t("Nuit (0 h – 6 h)"), 0, 6], [t("Matin (6 h – 12 h)"), 6, 12], [t("Après-midi (12 h – 18 h)"), 12, 18], [t("Soir (18 h – 24 h)"), 18, 24]]
    .map(([label, a, b]) => ({ label, ...tally(sorted.filter((g) => g.date.getHours() >= a && g.date.getHours() < b)) }))
    .filter((x) => x.n);

  const terms = (result) => [...groupBy(sorted.filter((g) => g.result === result), (g) => g.termination).entries()]
    .map(([k, list]) => ({ label: lookup(TERMINATION_FR, k), n: list.length }))
    .sort((a, b) => b.n - a.n);

  return {
    total: tally(sorted),
    byColor: { w: tally(sorted.filter((g) => g.color === "w")), b: tally(sorted.filter((g) => g.color === "b")) },
    byTimeClass: [...byTc.entries()].map(([tc, list]) => ({ tc, label: lookup(TIME_CLASS_FR, tc), ...tally(list) })).sort((a, b) => b.n - a.n),
    openings,
    ratings,
    mainTimeClass: mainTc,
    hours,
    winsBy: terms("win"),
    lossesBy: terms("loss"),
    streak: current,
    tilt: afterLoss.length >= 3 ? { n: afterLoss.length, score: tally(afterLoss).score } : null,
    first: sorted[0]?.date ?? null,
    last: sorted.at(-1)?.date ?? null,
  };
}
