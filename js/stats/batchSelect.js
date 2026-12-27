/**
 * Analyse de PLUSIEURS parties d'un profil : choix des parties (filtres) et
 * résumé statistique (moyenne, médiane, max, min) de chaque statistique importante.
 * Fonctions pures : pas de DOM, pas de moteur.
 */
import { readJson, isObj, oneOf } from "../utils/validate.js";
import { t } from "../i18n/index.js";

export const RESULTS = ["win", "draw", "loss"];
export const PERIODS = [7, 30, 90, 0]; // jours ; 0 = toutes les parties chargées
const KEY = "analyse:profile-filters";
const DAY = 86_400_000;

export const DEFAULT_FILTERS = { excludedTc: [], days: 0, color: "both", results: [...RESULTS] };

/** Filtres mémorisés : relus comme NON FIABLES (voir utils/validate.js). */
export function loadFilters() {
  const raw = readJson(KEY, null);
  if (!isObj(raw)) return { ...DEFAULT_FILTERS, results: [...RESULTS] };
  const list = (v, max) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.length <= 20).slice(0, max) : []);
  const results = list(raw.results, 3).filter((r) => RESULTS.includes(r));
  return {
    excludedTc: list(raw.excludedTc, 10),
    days: oneOf(raw.days, PERIODS, DEFAULT_FILTERS.days),
    color: oneOf(raw.color, ["both", "w", "b"], "both"),
    results: results.length ? results : [...RESULTS],
  };
}

export function saveFilters(f) {
  try {
    localStorage.setItem(KEY, JSON.stringify(f));
  } catch {
    /* stockage plein ou interdit : les filtres ne sont simplement pas retenus */
  }
}

/**
 * Indices (dans `games`, du plus récent au plus ancien) de TOUTES les parties qui passent les filtres.
 */
export function filterGames(games, f, now = Date.now()) {
  const since = f.days ? now - f.days * DAY : -Infinity;
  const out = [];
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    if (f.excludedTc.includes(g.timeClass)) continue;
    if (+g.date < since) continue;
    if (f.color !== "both" && g.color !== f.color) continue;
    if (!f.results.includes(g.result)) continue;
    out.push(i);
  }
  return out;
}

/**
 * Moyenne, médiane, max et min d'une série. `items` : [{ v, at }] ; les valeurs absentes sont ignorées.
 * `maxAt` / `minAt` : le `at` de la PREMIÈRE partie qui atteint le max / le min.
 */
export function summarize(items) {
  const xs = items.filter((x) => typeof x.v === "number" && Number.isFinite(x.v));
  if (!xs.length) return null;
  const sorted = xs.map((x) => x.v).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  let hi = xs[0], lo = xs[0];
  for (const x of xs) {
    if (x.v > hi.v) hi = x;
    if (x.v < lo.v) lo = x;
  }
  return {
    n: xs.length,
    mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
    max: hi.v, maxAt: hi.at,
    min: lo.v, minAt: lo.at,
  };
}

/**
 * Les statistiques importantes d'une partie analysée (voir computeGameStats).
 * better : "high" = plus c'est haut, mieux c'est ; "low" = l'inverse ; null = ni bien ni mal.
 */
export const BATCH_STATS = [
  { key: "accuracy", label: t("Précision"), unit: " %", digits: 1, better: "high", get: (s) => s.accuracy },
  { key: "acpl", label: t("Perte moyenne par coup (centipions)"), unit: "", digits: 0, better: "low", get: (s) => s.acpl },
  { key: "blunder", label: t("Gaffes"), unit: "", digits: 1, better: "low", get: (s) => s.counts.blunder ?? 0 },
  { key: "mistake", label: t("Erreurs"), unit: "", digits: 1, better: "low", get: (s) => s.counts.mistake ?? 0 },
  { key: "inaccuracy", label: t("Imprécisions"), unit: "", digits: 1, better: "low", get: (s) => s.counts.inaccuracy ?? 0 },
  { key: "misses", label: t("Occasions manquées"), unit: "", digits: 1, better: "low", get: (s) => s.misses },
  { key: "streak", label: t("Meilleure série de bons coups"), unit: "", digits: 1, better: "high", get: (s) => s.bestStreak },
  { key: "opening", label: t("Précision en ouverture"), unit: " %", digits: 1, better: "high", get: (s) => s.byPhase.opening.accuracy },
  { key: "middlegame", label: t("Précision en milieu de jeu"), unit: " %", digits: 1, better: "high", get: (s) => s.byPhase.middlegame.accuracy },
  { key: "endgame", label: t("Précision en finale"), unit: " %", digits: 1, better: "high", get: (s) => s.byPhase.endgame.accuracy },
  { key: "time", label: t("Temps moyen par coup (s)"), unit: "", digits: 1, better: null, get: (s) => s.time?.avg ?? null },
  { key: "book", label: t("Sortie de la théorie (coup n°)"), unit: "", digits: 1, better: null, get: (s) => s.bookExitMove },
  { key: "moves", label: t("Nombre de coups joués"), unit: "", digits: 1, better: null, get: (s) => s.moves },
  { key: "opp", label: t("Elo de l'adversaire"), unit: "", digits: 0, better: null, get: (s) => s.opponentRating },
];

/**
 * Tendance : moyenne de la moitié la plus RÉCENTE des parties moins celle de la moitié la plus ancienne
 * (la partie du milieu est écartée si le nombre est impair). `items` : [{ v, date }]. null sous 4 valeurs.
 */
export function trend(items) {
  const xs = items.filter((x) => typeof x.v === "number" && Number.isFinite(x.v)).sort((a, b) => a.date - b.date);
  if (xs.length < 4) return null;
  const half = xs.length >> 1;
  const mean = (arr) => arr.reduce((s, x) => s + x.v, 0) / arr.length;
  return { delta: mean(xs.slice(-half)) - mean(xs.slice(0, half)), half };
}

/**
 * Une ligne par statistique : { stat, sum, trend } ; les statistiques sans aucune valeur sont omises.
 * `dates[i]` : date (nombre) de la partie perGame[i], pour la tendance.
 */
export function summarizeGames(perGame, dates = []) {
  return BATCH_STATS
    .map((stat) => {
      const vals = perGame.map((s, at) => ({ v: stat.get(s), at, date: +dates[at] || 0 }));
      return { stat, sum: summarize(vals), trend: dates.length ? trend(vals) : null };
    })
    .filter((row) => row.sum);
}

/**
 * Tableur (CSV) : une ligne par partie. `sep` « ; » et virgule décimale pour le français / l'espagnol (Excel).
 * Une cellule qui commence par = + - @ est préfixée d'une apostrophe : pas de formule injectée par un pseudo.
 */
export function toCsv(header, rows, { sep = ",", decimal = "." } = {}) {
  const cell = (v) => {
    let s = v == null ? "" : typeof v === "number" ? String(v).replace(".", decimal) : String(v);
    if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /["\n\r]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(sep)).join("\r\n") + "\r\n";
}
