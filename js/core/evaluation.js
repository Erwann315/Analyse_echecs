/**
 * Mathématiques de l'évaluation — fonctions PURES (aucun effet de bord),
 * donc faciles à tester. Formules reprises du code source de Lichess
 * (lila AccuracyPercent.scala, scalachess eval.scala), vérifiées par l'agent.
 *
 * Convention : une « éval » est { cp, mate } du point de vue des BLANCS.
 */

const CP_CEILING = 1000;

/** Éval → centipions bornés (un mat vaut ±1000). */
export function evalToCp({ cp, mate }) {
  if (mate != null) return mate > 0 ? CP_CEILING : mate < 0 ? -CP_CEILING : 0;
  return Math.max(-CP_CEILING, Math.min(CP_CEILING, cp ?? 0));
}

/**
 * Probabilité de gain des Blancs (0–100) à partir d'une éval.
 * win% = 50 + 50 · (2 / (1 + e^(−0,00368208·cp)) − 1)
 */
export function winPercent(ev) {
  const cp = evalToCp(ev);
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** win% vu par un camp donné. */
export const winFor = (winWhite, color) => (color === "w" ? winWhite : 100 - winWhite);

/**
 * Précision d'un coup (0–100) à partir du win% du joueur avant/après.
 */
export function moveAccuracy(winBefore, winAfter) {
  if (winAfter >= winBefore) return 100;
  const d = winBefore - winAfter;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * d) - 3.166924740191411 + 1;
  return Math.max(0, Math.min(100, raw));
}

/** Écart-type de population. */
function stdDev(xs) {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length);
}

/**
 * Précision de partie à la Lichess : moyenne (pondérée par la volatilité
 * + harmonique) / 2, par couleur.
 *
 * @param {number[]} winsWhite  win% des Blancs pour CHAQUE position, initiale comprise (n+1 valeurs)
 * @param {"w"|"b"} firstColor  camp qui joue le premier coup
 * @returns {{w: number|null, b: number|null}}
 */
export function gameAccuracy(winsWhite, firstColor = "w") {
  const n = winsWhite.length;
  if (n < 2) return { w: null, b: null };

  const windowSize = Math.max(2, Math.min(8, Math.floor((n - 1) / 10)));
  const windows = [];
  const first = winsWhite.slice(0, windowSize);
  for (let i = 0; i < Math.min(windowSize, n) - 2; i++) windows.push(first);
  for (let i = 0; i + windowSize <= n; i++) windows.push(winsWhite.slice(i, i + windowSize));
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, stdDev(w))));

  const acc = { w: [], b: [] };
  for (let i = 0; i < n - 1; i++) {
    const color = (i % 2 === 0) === (firstColor === "w") ? "w" : "b";
    const before = winFor(winsWhite[i], color);
    const after = winFor(winsWhite[i + 1], color);
    acc[color].push({ a: moveAccuracy(before, after), w: weights[i] ?? 1 });
  }

  const combine = (list) => {
    if (!list.length) return null;
    const sw = list.reduce((s, x) => s + x.w, 0);
    const weighted = list.reduce((s, x) => s + x.a * x.w, 0) / sw;
    const harmonic = list.length / list.reduce((s, x) => s + 1 / Math.max(1, x.a), 0);
    return (weighted + harmonic) / 2;
  };
  return { w: combine(acc.w), b: combine(acc.b) };
}

/** Formatage lisible d'une éval (point de vue des Blancs) : « +1.3 », « M4 », « −M2 ». */
export function formatEval(ev) {
  if (!ev) return "–";
  if (ev.mate != null) {
    if (ev.mate === 0) return "#";
    return (ev.mate > 0 ? "M" : "−M") + Math.abs(ev.mate);
  }
  // On arrondit AVANT de choisir le signe : −3 cp s'affiche « 0.0 », pas « −0.0 ».
  const tenths = Math.round((ev.cp ?? 0) / 10);
  return (tenths > 0 ? "+" : tenths < 0 ? "−" : "") + (Math.abs(tenths) / 10).toFixed(1);
}
