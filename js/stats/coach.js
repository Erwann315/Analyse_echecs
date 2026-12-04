/**
 * Le Coach : transforme les statistiques en POINTS FAIBLES classés, chacun
 * avec ses PREUVES (coups cliquables) et des CONSEILS concrets.
 *
 * Garde-fous (recommandés par l'agent critique) :
 *  - un seuil minimal d'occurrences avant d'affirmer quoi que ce soit ;
 *  - toujours des exemples réels, jamais un conseil « dans le vide » ;
 *  - se taire plutôt qu'inventer : s'il n'y a rien de net, on le dit.
 *
 * Entrée : une liste de { stats, gameIndex } (1 partie ou un profil complet).
 */
import { phaseOf } from "./gameStats.js";
import { t } from "../i18n/index.js";

/** Phrases entières par pièce (genre et pluriel propres à chaque langue). */
const PIECE_TITLE = {
  p: t("Erreurs fréquentes avec vos pions"),
  n: t("Erreurs fréquentes avec vos cavaliers"),
  b: t("Erreurs fréquentes avec vos fous"),
  r: t("Erreurs fréquentes avec vos tours"),
  q: t("Erreurs fréquentes avec votre dame"),
  k: t("Erreurs fréquentes avec votre roi"),
};

/** Nom de la phase en minuscules (« Point faible : ouverture ») et complément de lieu (« en ouverture »). */
const PHASE_LOWER = { opening: t("ouverture"), middlegame: t("milieu de jeu"), endgame: t("finale") };
const PHASE_IN = { opening: t("en ouverture"), middlegame: t("en milieu de jeu"), endgame: t("en finale") };

/**
 * @typedef {{gameIndex:number, ply:number}} Evidence
 * @typedef {{id:string, title:string, severity:1|2|3, metric:string, detail:string, advice:string[], evidence:Evidence[]}} Insight
 */

/**
 * @param {{stats: ReturnType<import("./gameStats.js").computeGameStats>, gameIndex:number, game:any, analysis:any}[]} items
 * @returns {{weaknesses: Insight[], strengths: {title:string, detail:string}[]}}
 */
export function coach(items) {
  const n = items.length;
  const W = [];
  const S = [];
  const ev = (pick) => items.flatMap(({ stats, gameIndex }) => pick(stats).map((ply) => ({ gameIndex, ply })));
  const sum = (f) => items.reduce((s, it) => s + (f(it.stats) || 0), 0);
  const per = (x) => (n > 1 ? t("{avg} par partie", { avg: (x / n).toFixed(1) }) : t("{x} dans cette partie", { x }));

  // Évidences par motif tactique
  const motifPlies = (motif) =>
    items.flatMap(({ analysis, game, gameIndex, stats }) =>
      analysis.plies.flatMap((pa, i) =>
        game.plies[i].color === stats.color && (pa.explanations || []).some((e) => e.motif === motif) ? [{ gameIndex, ply: i }] : [],
      ),
    );

  // 1) Gaffes
  const blunders = sum((s) => s.blunderPlies.length);
  if (blunders >= Math.max(1, Math.ceil(n * 0.8))) {
    W.push({
      id: "blunders",
      title: t("Trop de gaffes"),
      severity: 3,
      metric: per(blunders),
      detail: t("Une gaffe fait basculer une partie à elle seule. C'est le levier de progression n°1 à tous les niveaux."),
      advice: [
        t("Avant chaque coup, faites la vérification « échecs, prises, menaces » : pour vous ET pour l'adversaire."),
        t("Demandez-vous : « Qu'est-ce que le dernier coup adverse menace ? »"),
        t("Utilisez le mode Entraînement pour rejouer ces positions jusqu'à trouver le bon coup."),
      ],
      evidence: ev((s) => s.blunderPlies),
    });
  }

  // 2) Pièces en prise
  const hanging = sum((s) => s.motifs.hanging);
  if (hanging >= Math.max(1, Math.ceil(n * 0.5))) {
    W.push({
      id: "hanging", title: t("Pièces laissées sans protection"), severity: 3, metric: per(hanging),
      detail: t("Une pièce attaquée et mal défendue se perd sur un simple coup adverse."),
      advice: [t("Après avoir choisi un coup, regardez chaque case où votre pièce arrive : qui l'attaque, qui la défend ?"), t("Comptez attaquants et défenseurs avant d'échanger.")],
      evidence: motifPlies("hanging"),
    });
  }

  // 3) Fourchettes subies
  const forks = sum((s) => s.motifs.fork);
  if (forks >= Math.max(1, Math.ceil(n * 0.3))) {
    W.push({
      id: "fork", title: t("Fourchettes subies"), severity: 2, metric: per(forks),
      detail: t("Vos pièces se retrouvent alignées sur des cases qu'un cavalier ou un pion peut attaquer en même temps."),
      advice: [t("Méfiez-vous des cases à un saut de cavalier de votre roi et de votre dame."), t("Entraînez-vous sur des exercices au thème « fourchette ».")],
      evidence: motifPlies("fork"),
    });
  }

  // 4) Occasions manquées
  const missed = sum((s) => s.misses + (s.motifs["missed-capture"] || 0) + (s.motifs["missed-mate"] || 0));
  if (missed >= Math.max(1, Math.ceil(n * 0.5))) {
    W.push({
      id: "missed", title: t("Occasions manquées"), severity: 2, metric: per(missed),
      detail: t("L'adversaire vous a offert du matériel ou un mat, et le coup gagnant n'a pas été joué."),
      advice: [t("Après chaque coup adverse, cherchez d'abord ce qu'il a laissé sans défense."), t("Regardez systématiquement les échecs et les prises disponibles : ce sont les coups les plus forcés.")],
      evidence: [...motifPlies("missed-capture"), ...motifPlies("missed-mate")],
    });
  }

  // 5) Mat autorisé
  const mates = sum((s) => s.motifs["mate-threat"]);
  if (mates >= 1) {
    W.push({
      id: "mate", title: t("Sécurité du roi"), severity: 3, metric: per(mates),
      detail: t("Un coup a permis à l'adversaire de forcer le mat."),
      advice: [t("Gardez des défenseurs près de votre roi et une case de fuite (« luft »)."), t("Quand l'adversaire accumule des pièces vers votre roi, priorisez la défense.")],
      evidence: motifPlies("mate-threat"),
    });
  }

  // 6) Phase la plus faible
  const phaseAcc = {};
  for (const ph of ["opening", "middlegame", "endgame"]) {
    const xs = items.map((it) => it.stats.byPhase[ph].accuracy).filter((x) => x != null);
    if (xs.length) phaseAcc[ph] = xs.reduce((a, b) => a + b, 0) / xs.length;
  }
  const phases = Object.entries(phaseAcc).sort((a, b) => a[1] - b[1]);
  if (phases.length >= 2 && phases[0][1] < 75 && phases.at(-1)[1] - phases[0][1] >= 8) {
    const [ph, acc] = phases[0];
    W.push({
      id: "phase-" + ph, title: t("Point faible : {phase}", { phase: PHASE_LOWER[ph] }), severity: 2,
      metric: t("{acc} % de précision (contre {other} % {where})", { acc: acc.toFixed(0), other: phases.at(-1)[1].toFixed(0), where: PHASE_IN[phases.at(-1)[0]] }),
      detail: PHASE_ADVICE[ph].detail,
      advice: PHASE_ADVICE[ph].advice,
      evidence: ev((s) => s.errorPlies).filter((e) => phaseOfEvidence(items, e) === ph).slice(0, 6),
    });
  }
  if (phases.length && phases.at(-1)[1] >= 85) S.push({ title: t("Solide {where}", { where: PHASE_IN[phases.at(-1)[0]] }), detail: t("{acc} % de précision dans cette phase.", { acc: phases.at(-1)[1].toFixed(0) }) });

  // 7) Gestion du temps
  const zeit = sum((s) => s.time?.zeitnotErrors.length);
  if (zeit >= Math.max(2, Math.ceil(n * 0.5))) {
    W.push({
      id: "zeitnot", title: t("Erreurs en manque de temps"), severity: 2, metric: per(zeit),
      detail: t("Vos erreurs arrivent quand la pendule presse : le problème est la gestion du temps, pas forcément le niveau de jeu."),
      advice: [t("Jouez plus vite les coups simples (reprises évidentes, coups d'ouverture connus)."), t("Gardez au moins 20 % de votre temps pour la fin de partie."), t("Essayez une cadence avec incrément (ex. 10+5).")],
      evidence: ev((s) => s.time?.zeitnotErrors ?? []),
    });
  }
  const hasty = sum((s) => s.time?.hastyErrors.length);
  if (hasty >= Math.max(2, Math.ceil(n * 0.5))) {
    W.push({
      id: "hasty", title: t("Coups joués trop vite"), severity: 2, metric: per(hasty),
      detail: t("Plusieurs erreurs ont été jouées en moins de 5 secondes, alors que la position demandait du calcul."),
      advice: [t("Quand la position change brusquement (prise, échec, menace), prenez 10 secondes de plus."), t("Ne pré-déplacez pas (premove) dans les positions tactiques.")],
      evidence: ev((s) => s.time?.hastyErrors ?? []),
    });
  }

  // 8) Avantage non converti
  const notConv = items.filter((it) => it.stats.notConverted);
  if (notConv.length >= Math.max(1, Math.ceil(n * 0.25))) {
    W.push({
      id: "conversion", title: t("Avantage décisif non converti"), severity: 2,
      metric: n > 1 ? t("{k} parties sur {n}", { k: notConv.length, n }) : t("dans cette partie"),
      detail: t("Vous avez atteint une position gagnante (≥ 90 % de chances de gain) sans gagner la partie."),
      advice: [t("En position gagnante, simplifiez : échangez les pièces, pas les pions."), t("Cherchez d'abord à neutraliser le contre-jeu adverse avant d'attaquer.")],
      evidence: notConv.map((it) => ({ gameIndex: it.gameIndex, ply: Math.max(0, it.stats.notConverted.at - 1) })),
    });
  }

  // 9) Pièce la plus souvent fautive
  const pieceErr = {};
  for (const it of items) for (const [k, v] of Object.entries(it.stats.errorPieces)) pieceErr[k] = (pieceErr[k] || 0) + v;
  const topPiece = Object.entries(pieceErr).sort((a, b) => b[1] - a[1])[0];
  if (topPiece && topPiece[1] >= Math.max(3, n)) {
    W.push({
      id: "piece-" + topPiece[0], title: PIECE_TITLE[topPiece[0]], severity: 1,
      metric: t("{n} erreurs", { n: topPiece[1] }),
      detail: t("Une même pièce revient souvent dans vos erreurs : un indice sur un schéma de jeu à revoir."),
      advice: [PIECE_TIPS[topPiece[0]] ?? t("Revoyez ces positions dans le mode Entraînement.")],
      evidence: [],
    });
  }

  // Points forts
  const brill = sum((s) => s.brilliantPlies.length);
  if (brill) S.push({ title: t("Sens tactique"), detail: brill > 1 ? t("{n} coups brillants ou uniques trouvés.", { n: brill }) : t("{n} coup brillant ou unique trouvé.", { n: brill }) });
  const streak = Math.max(...items.map((it) => it.stats.bestStreak));
  if (streak >= 8) S.push({ title: t("Régularité"), detail: t("Jusqu'à {n} bons coups d'affilée.", { n: streak }) });
  const acc = items.map((it) => it.stats.accuracy).filter((x) => x != null);
  if (acc.length && acc.reduce((a, b) => a + b, 0) / acc.length >= 85) S.push({ title: t("Précision élevée"), detail: t("Votre précision moyenne dépasse 85 %.") });

  W.sort((a, b) => b.severity - a.severity || b.evidence.length - a.evidence.length);
  return { weaknesses: W, strengths: S };
}

function phaseOfEvidence(items, e) {
  const it = items.find((x) => x.gameIndex === e.gameIndex);
  return phaseOf(it.game.plies[e.ply].fenBefore, e.ply);
}

const PHASE_ADVICE = {
  opening: {
    detail: t("Vos premiers coups vous mettent déjà en difficulté."),
    advice: [t("Respectez les principes : développez cavaliers et fous, roquez tôt, ne sortez pas la dame trop vite."), t("Choisissez 1 ouverture avec les Blancs et 2 défenses avec les Noirs, et apprenez leurs idées (pas seulement les coups).")],
  },
  middlegame: {
    detail: t("Le milieu de jeu, riche en tactiques, est la phase où vous perdez le plus de terrain."),
    advice: [t("Faites 15 minutes d'exercices tactiques par jour."), t("Avant chaque coup, listez les pièces non défendues des deux camps.")],
  },
  endgame: {
    detail: t("Vos finales manquent de précision : beaucoup de points se perdent après les échanges."),
    advice: [t("Apprenez les finales de base : roi + pion contre roi, opposition, règle du carré, finales de tours (Lucena, Philidor)."), t("En finale, activez votre roi : c'est une pièce d'attaque.")],
  },
};

const PIECE_TIPS = {
  q: t("Votre dame s'expose trop tôt ou trop seule : faites-la jouer avec le soutien des autres pièces."),
  n: t("Vos cavaliers finissent souvent sur des cases attaquables : cherchez-leur des avant-postes protégés par un pion."),
  b: t("Vos fous se retrouvent mal placés : gardez-les sur des diagonales ouvertes et évitez de les enfermer derrière vos pions."),
  r: t("Vos tours sont impliquées dans des erreurs : placez-les sur des colonnes ouvertes et méfiez-vous de la rangée arrière."),
  p: t("Beaucoup d'erreurs viennent de coups de pion : un pion ne recule jamais, chaque poussée affaiblit des cases."),
  k: t("Votre roi est souvent impliqué : surveillez sa sécurité tant que les dames sont sur l'échiquier."),
};
