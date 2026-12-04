/**
 * Le « POURQUOI » d'une erreur, en langage naturel.
 *
 * Idée : on ne se contente pas de dire « gaffe ». On rejoue la RÉFUTATION
 * (meilleure réponse adverse donnée par Stockfish) et on cherche, par
 * règles, le motif tactique qui punit le coup :
 *   - pièce laissée en prise        - fourchette
 *   - menace de mat                 - matériel perdu au bout de la variante
 * et, côté occasions ratées :
 *   - prise gagnante non jouée      - mat manqué
 *
 * Chaque motif a un identifiant stable (« hanging », « fork »…) : le Coach
 * les compte pour repérer les habitudes du joueur.
 */
import { Chess } from "../../vendor/chess.js";
import { sanLocal, playUci, PIECE_VALUE } from "./game.js";
import { t } from "../i18n/index.js";

// Ici le roi « vaut » plus que tout : un roi qui attaque est l'attaquant le
// plus cher (il ne peut prendre qu'une pièce non défendue), et une
// fourchette sur le roi est toujours grave.
const VALUE = { ...PIECE_VALUE, k: 100 };

/** « votre cavalier »… (groupes nominaux complets : article et genre changent d'une langue à l'autre). */
export const YOUR_PIECE = { p: t("votre pion"), n: t("votre cavalier"), b: t("votre fou"), r: t("votre tour"), q: t("votre dame"), k: t("votre roi") };
/** « votre dame d5 »… */
const YOUR_PIECE_AT = {
  n: (square) => t("votre cavalier {square}", { square }),
  b: (square) => t("votre fou {square}", { square }),
  r: (square) => t("votre tour {square}", { square }),
  q: (square) => t("votre dame {square}", { square }),
  k: (square) => t("votre roi {square}", { square }),
};
/** « le cavalier adverse »… */
const THEIR_PIECE = { p: t("le pion adverse"), n: t("le cavalier adverse"), b: t("le fou adverse"), r: t("la tour adverse"), q: t("la dame adverse"), k: t("le roi adverse") };

export const MOTIFS = {
  hanging: t("Pièce laissée en prise"),
  fork: t("Fourchette subie"),
  "mate-threat": t("Mat autorisé"),
  "material": t("Perte de matériel"),
  "missed-capture": t("Gain de matériel manqué"),
  "missed-mate": t("Mat manqué"),
};

const play = playUci;

/**
 * La pièce de `color` en `square` est-elle « en prise » au sens d'un SEE
 * simplifié : attaquée par une pièce moins chère, ou attaquée et non défendue ?
 * (Exporté : la détection de sacrifice de classify.js utilise le même test.)
 */
export function isEnPrise(c, square, color) {
  const piece = c.get(square);
  if (!piece) return false;
  const attackers = takers(c, square, color === "w" ? "b" : "w");
  if (!attackers.length) return false;
  const cheapest = Math.min(...attackers.map((sq) => VALUE[c.get(sq).type]));
  const defended = c.attackers(square, color).length > 0;
  // Un roi ne peut pas prendre une pièce défendue.
  if (cheapest === VALUE.k && defended) return false;
  return cheapest < VALUE[piece.type] || !defended;
}

/**
 * Cases des pièces de `by` qui peuvent prendre en `square`. Si c'est à `by` de jouer,
 * on ne garde que les prises LÉGALES : une pièce clouée ne compte pas comme attaquant.
 */
function takers(c, square, by) {
  if (c.turn() !== by) return c.attackers(square, by);
  return c.moves({ verbose: true }).filter((m) => m.to === square && m.captured).map((m) => m.from);
}

/** Pièces de `color` (≥ cavalier) en prise, de la plus chère à la moins chère. */
function hangingPieces(c, color) {
  const out = [];
  for (const row of c.board()) {
    for (const p of row) {
      if (!p || p.color !== color || p.type === "k" || VALUE[p.type] < 3) continue;
      if (isEnPrise(c, p.square, color)) out.push(p);
    }
  }
  return out.sort((a, b) => VALUE[b.type] - VALUE[a.type]);
}

/** Bilan matériel pour `color`. */
function material(c, color) {
  let s = 0;
  for (const row of c.board()) for (const p of row) if (p && p.type !== "k") s += (p.color === color ? 1 : -1) * VALUE[p.type];
  return s;
}

/**
 * Explique un coup.
 * @param {import("./game.js").Ply} ply
 * @param {import("./analyzer.js").PlyAnalysis} pa
 * @param {string[]} refutation  PV adverse depuis fenAfter (UCI)
 * @param {{cp:number|null, mate:number|null}} evalAfter  éval (Blancs) après le coup
 * @returns {{motif: string, text: string}[]}
 */
export function explainMove(ply, pa, refutation = [], evalAfter = pa.evalAfter, bestPv = []) {
  const out = [];
  const me = ply.color;
  const bad = ["inaccuracy", "mistake", "blunder"].includes(pa.category);
  if (!bad) return out;

  // 1) Mat manqué
  if (pa.tags.includes("mate-missed") && pa.bestSan) {
    out.push({ motif: "missed-mate", text: t("Il y avait un mat forcé, qui commençait par {move}.", { move: sanLocal(pa.bestSan) }) });
  }

  // 2) Mat autorisé
  const mateAgainst = evalAfter?.mate != null && (me === "w" ? evalAfter.mate < 0 : evalAfter.mate > 0);
  if (mateAgainst) {
    const n = Math.abs(evalAfter.mate);
    const line = sanLine(ply.fenAfter, refutation, Math.min(n * 2 - 1, 7));
    out.push({ motif: "mate-threat", text: line ? t("Ce coup autorise un mat en {n} : {line}.", { n, line }) : t("Ce coup autorise un mat en {n}.", { n }) });
    return out;
  }

  const c = new Chess(ply.fenAfter);

  // 3) Pièce laissée en prise, et capturée par la réfutation.
  //    Garde-fous contre les faux positifs (ex. 4…Fxf3 5.Dxf3 : simple échange) :
  //     - la pièce qui vient de bouger a pris au moins sa valeur → échange, pas une pièce en prise ;
  //     - on vérifie la perte NETTE : matériel après 2 demi-coups de la réfutation
  //       (la prise + notre reprise éventuelle), comparé au matériel AVANT notre coup.
  const hanging = hangingPieces(c, me);
  const first = refutation[0];
  if (hanging.length && first) {
    const target = hanging.find((p) => p.square === first.slice(2, 4));
    const fairTrade = target && target.square === ply.to && ply.captured && VALUE[ply.captured] >= VALUE[target.type];
    if (target && !fairTrade && netLoss(ply.fenBefore, ply.uci, refutation, 2, me) >= 2) {
      const san = sanLine(ply.fenAfter, [first], 1);
      const piece = cap(YOUR_PIECE[target.type]);
      const feminine = target.type === "q" || target.type === "r";
      out.push({
        motif: "hanging",
        text: feminine
          ? t("{piece} en {square} n'est pas assez protégée : {move} le gagne.", { piece, square: target.square, move: san })
          : t("{piece} en {square} n'est pas assez protégé : {move} le gagne.", { piece, square: target.square, move: san }),
      });
    }
  }

  // 4) Fourchette : la réponse adverse attaque deux pièces de valeur (ou le roi + une pièce)
  if (first && !out.some((o) => o.motif === "hanging")) {
    const c2 = new Chess(ply.fenAfter);
    const m = play(c2, first);
    if (m) {
      const attacked = [];
      for (const row of c2.board()) {
        for (const p of row) {
          if (!p || p.color !== me || VALUE[p.type] < 3) continue;
          // Une cible compte si elle vaut PLUS que l'attaquant, ou si elle n'est pas défendue.
          if (!c2.attackers(p.square, m.color).includes(m.to)) continue;
          if (p.type === "k" || VALUE[p.type] > VALUE[m.piece] || !c2.attackers(p.square, me).length) attacked.push(p);
        }
      }
      if (attacked.length >= 2) {
        const names = attacked.sort((a, b) => VALUE[b.type] - VALUE[a.type]).slice(0, 2).map((p) => YOUR_PIECE_AT[p.type](p.square));
        out.push({ motif: "fork", text: t("Après {move}, {attacker} attaque à la fois {first} et {second} : c'est une fourchette.", { move: sanLocal(m.san), attacker: THEIR_PIECE[m.piece], first: names[0], second: names[1] }) });
      }
    }
  }

  // 5) Matériel perdu au bout de la variante. Le bilan part de la position
  //    AVANT notre coup : une prise suivie d'une reprise ne compte pas comme une perte.
  if (!out.length && refutation.length) {
    const lost = netLoss(ply.fenBefore, ply.uci, refutation, 8, me);
    if (lost >= 2) {
      out.push({ motif: "material", text: t("La meilleure suite adverse ({line}) vous coûte environ {n} points de matériel.", { line: sanLine(ply.fenAfter, refutation, 5), n: lost }) });
    }
  }

  // 6) Prise gagnante non jouée — seulement si elle GAGNE vraiment du matériel
  //    (Fxf6 Dxf6 n'est qu'un échange : rien n'était « à gagner »).
  if (pa.bestUci && pa.bestSan?.includes("x") && bestPv[0] === pa.bestUci) {
    const cb = new Chess(ply.fenBefore);
    const victim = cb.get(pa.bestUci.slice(2, 4));
    const gain = -netLoss(ply.fenBefore, bestPv[0], bestPv.slice(1), 1, me);
    if (victim && VALUE[victim.type] >= 3 && gain >= 2 && !out.some((o) => o.motif === "missed-mate")) {
      out.push({ motif: "missed-capture", text: t("Vous pouviez gagner {piece} avec {move}.", { piece: THEIR_PIECE[victim.type], move: sanLocal(pa.bestSan) }) });
    }
  }

  return out;
}

/**
 * Matériel perdu par `color` entre la position `fenBefore` et la position
 * obtenue après son coup `uci` puis `plies` demi-coups de la variante `pv`.
 */
function netLoss(fenBefore, uci, pv, plies, color) {
  const c = new Chess(fenBefore);
  const before = material(c, color);
  if (!play(c, uci)) return 0;
  for (const u of pv.slice(0, plies)) if (!play(c, u)) break;
  return before - material(c, color);
}

function sanLine(fen, pv, max) {
  const c = new Chess(fen);
  const out = [];
  for (const u of pv.slice(0, max)) {
    const m = play(c, u);
    if (!m) break;
    out.push(sanLocal(m.san));
  }
  return out.join(" ");
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
