/**
 * Base d'ouvertures (lichess-org/chess-openings, licence CC0, ~3 800 lignes).
 *
 * Les fichiers TSV ne donnent que les coups (« 1. e4 e5 2. Nf3 »). On rejoue
 * chaque ligne une fois avec chess.js pour indexer la POSITION obtenue
 * (EPD = FEN sans les compteurs). Ainsi une transposition est reconnue,
 * même si les coups ont été joués dans un autre ordre.
 *
 * Chargement paresseux et unique (≈ 0,4 Mo, mis en cache par le navigateur).
 */
import { Chess } from "../../vendor/chess.js";

const FILES = ["a", "b", "c", "d", "e"].map((f) => new URL(`../../vendor/openings/${f}.tsv`, import.meta.url));

/** @type {Promise<Map<string, {eco: string, name: string}>>|null} */
let bookPromise = null;

/** FEN → clé de position (pièces, trait, roques, en passant). */
export const epd = (fen) => fen.split(" ").slice(0, 4).join(" ");

export function loadBook() {
  if (bookPromise) return bookPromise;
  bookPromise = (async () => {
    const texts = await Promise.all(FILES.map((u) => fetch(u).then((r) => (r.ok ? r.text() : ""))));
    const book = new Map();
    const chess = new Chess();
    for (const text of texts) {
      for (const line of text.split("\n").slice(1)) {
        const [eco, name, pgn] = line.split("\t");
        if (!pgn) continue;
        chess.reset();
        try {
          for (const san of pgn.replace(/\d+\.\s*/g, "").trim().split(/\s+/)) chess.move(san);
        } catch {
          continue;
        }
        const key = epd(chess.fen());
        // On garde le nom le plus précis (le plus long) pour une position donnée.
        const prev = book.get(key);
        if (!prev || name.length > prev.name.length) book.set(key, { eco, name });
      }
    }
    return book;
  })().catch(() => new Map());
  return bookPromise;
}

/**
 * Marque les coups « théoriques » : consécutifs depuis le début, tant que
 * la position obtenue figure dans la base. Renvoie aussi l'ouverture atteinte.
 * @param {import("./game.js").Ply[]} plies
 */
export async function detectBook(plies) {
  const book = await loadBook();
  const isBook = new Array(plies.length).fill(false);
  let opening = null;
  for (let i = 0; i < plies.length; i++) {
    const hit = book.get(epd(plies[i].fenAfter));
    if (!hit) break;
    isBook[i] = true;
    opening = hit;
  }
  return { isBook, opening };
}
