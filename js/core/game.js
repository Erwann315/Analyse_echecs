/**
 * Lecture d'une partie (PGN) → GameRecord : la structure que tout le reste
 * de l'application consomme. On s'appuie sur chess.js pour les règles.
 */
import { Chess } from "../../vendor/chess.js";
import { t, lang } from "../i18n/index.js";

/** Taille max acceptée pour un PGN collé ou importé (protection anti-gel). */
export const MAX_PGN_BYTES = 2_000_000; // un fichier .pgn entier (plusieurs parties)
const MAX_GAME_CHARS = 80_000; // une seule partie
const MAX_PLIES = 600;

/**
 * @typedef {Object} Ply              Un demi-coup.
 * @property {number} index           0 pour le 1er coup des Blancs
 * @property {"w"|"b"} color          camp qui joue ce coup
 * @property {number} moveNumber      numéro de coup affiché (1, 1, 2, 2…)
 * @property {string} san             notation algébrique (« Cf3 » en anglais : Nf3)
 * @property {string} uci             e2e4, e7e8q…
 * @property {string} from
 * @property {string} to
 * @property {string} piece           p n b r q k
 * @property {string|undefined} captured
 * @property {string} fenBefore
 * @property {string} fenAfter
 * @property {number|null} clock      secondes restantes après le coup
 * @property {number|null} timeSpent  secondes passées sur ce coup
 *
 * @typedef {Object} GameRecord
 * @property {string} id
 * @property {Record<string,string>} headers
 * @property {string} startFen
 * @property {Ply[]} plies
 * @property {string} pgn
 * @property {string} source          "pgn" | "chesscom" | "lichess"
 */

/** Découpe un fichier contenant plusieurs parties. */
export function splitPgn(text) {
  return text
    .replace(/\r\n?/g, "\n")
    // Coupe avant chaque « [Event ». Pas de \s* en tête : sur une entrée pleine de sauts de ligne,
    // l'ancienne expression avait un coût cubique (10 Ko suffisaient à geler l'onglet).
    .split(/\n(?=[ \t]*\[Event[ \t])/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

/** Convertit « 1:02:03.4 » en secondes. */
function clockToSeconds(str) {
  const parts = str.split(":").map(Number);
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}

/**
 * Extrait les horloges [%clk …] dans l'ordre d'apparition.
 * (Plus fiable que getComments() de chess.js, indexé par FEN : une même
 *  position répétée écraserait le commentaire.)
 */
function extractClocks(pgn) {
  const movetext = pgn.replace(/^[ \t]*\[[^\]\n]*\][ \t]*$/gm, "");
  const clocks = [...movetext.matchAll(/\[%clk\s+([\d:.]+)\]/g)].map((m) => clockToSeconds(m[1]));
  // Une seule horloge invalide (« 1.2.3 ») rend toutes les horloges inutilisables plutôt que de produire NaN.
  return clocks.every((v) => Number.isFinite(v) && v >= 0 && v <= 604_800) ? clocks : [];
}

/** Lit l'incrément d'un tag TimeControl (« 180+2 » → 2). */
function incrementOf(headers) {
  const m = /^\d+\+(\d+)$/.exec(headers.TimeControl || "");
  return m ? Number(m[1]) : 0;
}

/**
 * chess.js accepte des positions que Stockfish refuse (il plante alors) : plus de 16 pièces ou 8 pions
 * dans un camp, ou le roi du camp qui n'a PAS le trait en échec (on pourrait le capturer).
 */
export function engineCanPlay(fen) {
  const [board, turn] = fen.split(" ");
  for (const side of [/[PNBRQK]/g, /[pnbrqk]/g]) {
    const pieces = board.match(side) || [];
    if (pieces.length > 16 || pieces.filter((p) => p.toLowerCase() === "p").length > 8) return false;
  }
  try {
    return !new Chess(`${board} ${turn === "w" ? "b" : "w"} - - 0 1`).isCheck();
  } catch {
    return false;
  }
}

/** En-têtes PGN bornés : un nom de 10 000 caractères ou un Elo « 1e999 » ne doivent pas casser l'affichage. */
function cleanHeaders(raw) {
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "__proto__" || typeof value !== "string") continue;
    if (/Elo$/.test(key) && !/^\d{1,4}$/.test(value)) continue;
    out[key] = key !== "FEN" && value.length > 80 ? value.slice(0, 79) + "…" : value; // une FEN ne se coupe pas
  }
  return out;
}

/**
 * Parse UNE partie PGN.
 * @param {string} pgn
 * @param {string} [source]
 * @returns {GameRecord}
 */
export function parseGame(pgn, source = "pgn") {
  // Limites anti-blocage : lire 4 000 demi-coups gèle l'onglet ~3,5 s, et les analyser prendrait une demi-heure.
  // La plus longue partie de tournoi connue fait 538 demi-coups : 600 est largement suffisant.
  if (pgn.length > MAX_GAME_CHARS) throw new Error(t("Partie trop volumineuse (80 000 caractères maximum)."));
  // Comptage rapide AVANT la lecture complète (coûteuse) : 14 000 coups légaux tiennent en 80 000 caractères.
  if ((pgn.match(/\d+\.(?!\.)/g) || []).length > 1000) throw new Error(t("Partie trop longue ({max} demi-coups maximum).", { max: MAX_PLIES }));
  const chess = new Chess();
  try {
    chess.loadPgn(pgn, { strict: false });
  } catch {
    throw new Error(t("PGN illisible : vérifiez le texte collé (en-têtes entre crochets, puis les coups)."));
  }

  const headers = cleanHeaders(chess.getHeaders());
  const history = chess.history({ verbose: true });
  if (!history.length) throw new Error(t("La partie ne contient aucun coup."));
  if (history.length > MAX_PLIES) throw new Error(t("Partie trop longue ({max} demi-coups maximum).", { max: MAX_PLIES }));

  const clocks = extractClocks(pgn);
  const hasClocks = clocks.length === history.length;
  const inc = incrementOf(headers);
  const base = Number((headers.TimeControl || "").split("+")[0]);
  const startTime = Number.isFinite(base) && base > 0 && base <= 604_800 ? base : null;

  /** @type {Ply[]} */
  const plies = history.map((m, i) => {
    const color = m.color;
    const clock = hasClocks ? clocks[i] : null;
    // Temps passé = horloge précédente du même camp − horloge actuelle + incrément.
    let timeSpent = null;
    if (hasClocks) {
      const prev = i >= 2 ? clocks[i - 2] : startTime;
      if (prev != null) timeSpent = Math.max(0, +(prev - clock + inc).toFixed(1));
    }
    return {
      index: i,
      color,
      moveNumber: 0, // calculé juste après
      san: m.san,
      uci: m.from + m.to + (m.promotion || ""),
      from: m.from,
      to: m.to,
      piece: m.piece,
      captured: m.captured,
      promotion: m.promotion,
      fenBefore: m.before,
      fenAfter: m.after,
      clock,
      timeSpent,
    };
  });

  // Numérotation correcte même si la partie commence par un coup noir.
  const startFen = history[0].before;
  if (!engineCanPlay(startFen)) throw new Error(t("Position de départ impossible (trop de pièces, ou roi en prise) : Stockfish ne peut pas l'analyser."));
  const startFull = Number(startFen.split(" ")[5]) || 1;
  const offset = history[0].color === "b" ? 1 : 0;
  for (const p of plies) p.moveNumber = startFull + Math.floor((p.index + offset) / 2);

  return {
    id: hashString(pgn),
    headers,
    startFen,
    plies,
    pgn,
    source,
  };
}

/** Parse un texte pouvant contenir plusieurs parties ; ignore les invalides. */
export function parseMany(text, source = "pgn") {
  const games = [];
  const errors = [];
  if (text.length > MAX_PGN_BYTES) return { games, errors: [t("Texte trop volumineux (max 2 Mo).")] };
  // On n'analyse qu'une partie : on s'arrête à la première valide (un fichier piégé ne gèle pas l'onglet).
  const chunks = splitPgn(text);
  for (const chunk of chunks.slice(0, 200)) {
    try {
      games.push(parseGame(chunk, source));
      break;
    } catch (e) {
      errors.push(e.message);
    }
  }
  return { games, errors, total: chunks.length };
}

/** Hash FNV-1a 32 bits : identifiant stable et court pour une partie. */
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Joue un coup UCI (« e2e4 », « e7e8q ») sur une instance chess.js.
 * Renvoie le coup joué, ou null s'il est illégal (chess.js 1.x lève une exception).
 */
export function playUci(chess, uci) {
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }) ?? null;
  } catch {
    return null;
  }
}

/** Conversion d'un coup UCI en SAN depuis une FEN donnée (ou null). */
export function uciToSan(fen, uci) {
  try {
    return playUci(new Chess(fen), uci)?.san ?? null;
  } catch {
    return null; // FEN invalide
  }
}

/** Convertit une suite UCI (variante principale) en SAN, en s'arrêtant au 1er coup illégal. */
export function pvToSan(fen, pv, max = 8) {
  const out = [];
  try {
    const c = new Chess(fen);
    for (const uci of pv.slice(0, max)) {
      const m = playUci(c, uci);
      if (!m) break;
      out.push(m.san);
    }
  } catch {
    /* FEN invalide : on garde ce qu'on a */
  }
  return out;
}

/** Valeur matérielle classique des pièces (le roi ne se « compte » pas). */
export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Noms des pièces dans la langue courante, sans article (pour les textes explicatifs). */
export const PIECE_NAME = { p: t("pion"), n: t("cavalier"), b: t("fou"), r: t("tour"), q: t("dame"), k: t("roi") };

/** Lettres des pièces dans la notation des coups, selon la langue (le SAN de chess.js est en anglais). */
const SAN_LETTERS = {
  fr: { N: "C", B: "F", R: "T", Q: "D", K: "R" },
  es: { N: "C", B: "A", R: "T", Q: "D", K: "R" },
  en: { N: "N", B: "B", R: "R", Q: "Q", K: "K" },
};

/** SAN anglaise → notation de la langue courante (français : Cf3, Fb5, Td1, Dd8, Rg1 ; espagnol : Cf3, Ab5, Td1, Dd8, Rg1). */
export function sanLocal(san) {
  return san.replace(/[NBRQK]/g, (c) => SAN_LETTERS[lang][c]);
}

/** Libellé d'un demi-coup : « 12. Cf3 » pour les Blancs, « 12… Cf6 » pour les Noirs. */
export function moveLabel(ply) {
  return `${ply.moveNumber}${ply.color === "w" ? "." : "…"} ${sanLocal(ply.san)}`;
}

/**
 * Horloge en secondes → « 4:05 », « 1:02:03 ».
 * Avec `tenths`, les dixièmes apparaissent sous 20 s (« 0:07.4 »), comme sur les sites d'échecs.
 */
export function formatClock(sec, { tenths = false } = {}) {
  const withTenths = tenths && sec < 20;
  // On arrondit AVANT de découper : 7,96 s donne « 0:08.0 » (et non « 0:07.0 »), 7,3 s donne « 0:07.3 ».
  const t = withTenths ? Math.round(sec * 10) / 10 : sec;
  const m = Math.floor(t / 60);
  const s = String(Math.floor(t % 60)).padStart(2, "0");
  if (m >= 60) return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${s}`;
  return `${m}:${s}${withTenths ? "." + (Math.round(t * 10) % 10) : ""}`;
}

/** Partie d'exemple (domaine public) : Morphy – Duc de Brunswick & Comte Isouard, Paris 1858. */
export const SAMPLE_PGN = `[Event "Opéra de Paris"]
[Site "Paris FRA"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duc de Brunswick & Comte Isouard"]
[Result "1-0"]
[ECO "C41"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;
