/**
 * Paquet d'exercices tirés de VOS erreurs, avec répétition espacée
 * (système de Leitner, 5 boîtes) :
 *   - réussi  → la carte monte d'une boîte, on la revoit plus tard ;
 *   - raté    → retour en boîte 1, on la revoit dans 10 minutes.
 * Stocké en localStorage (sur l'appareil uniquement).
 */
import { winPercent, winFor } from "../core/evaluation.js";
import { epd } from "../core/openings.js";
import { readJson, isObj, str, num, oneOf, isUci, looksLikeFen } from "../utils/validate.js";
import { validateFen } from "../../vendor/chess.js";
import { sanLocal } from "../core/game.js";

const KEY = "analyse:deck";
const DAY = 86_400_000;
const INTERVALS = [10 * 60_000, DAY, 3 * DAY, 7 * DAY, 16 * DAY]; // délai avant de revoir, selon la boîte (1 à 5)

/**
 * @typedef {Object} Card
 * @property {string} id
 * @property {string} fen          position AVANT l'erreur (le joueur doit jouer)
 * @property {string[]} solutions  coups UCI acceptés (meilleur + alternatives quasi équivalentes)
 * @property {string[]} pv         suite principale (UCI)
 * @property {string} played       le coup réellement joué (l'erreur)
 * @property {string} category
 * @property {string} hint         indice textuel (motif)
 * @property {string} label        « Partie X · 23. Fd6 »
 * @property {number} box
 * @property {number} due
 */

const CATS = ["mistake", "blunder", "inaccuracy"];

/** Carte relue du stockage → carte propre, ou null si elle est invalide (donnée non fiable). */
function cleanCard(c) {
  if (!isObj(c) || !looksLikeFen(c.fen) || !validateFen(c.fen).ok) return null; // position jouable, pas seulement bien formée
  const solutions = Array.isArray(c.solutions) ? c.solutions.filter(isUci).slice(0, 4) : [];
  if (!solutions.length) return null;
  return {
    id: str(c.id, 100, c.fen),
    fen: c.fen,
    solutions,
    pv: Array.isArray(c.pv) ? c.pv.filter(isUci).slice(0, 12) : [],
    played: isUci(c.played) ? c.played : solutions[0],
    category: oneOf(c.category, CATS, "mistake"),
    hint: str(c.hint, 400),
    label: str(c.label, 200),
    box: Math.round(num(c.box, 1, 5, 1)),
    due: num(c.due, 0, 8.64e15, Date.now()),
  };
}

export function loadDeck() {
  const raw = readJson(KEY, []);
  return Array.isArray(raw) ? raw.slice(-500).map(cleanCard).filter(Boolean) : [];
}

function saveDeck(deck) {
  try {
    localStorage.setItem(KEY, JSON.stringify(deck.slice(-500)));
  } catch {
    /* stockage plein ou indisponible */
  }
}

/**
 * Ajoute au paquet les erreurs/gaffes d'une partie analysée (sans doublon).
 * @returns {number} nombre de cartes ajoutées
 */
export function addFromAnalysis(game, analysis, color, label = "") {
  const deck = loadDeck();
  const known = new Set(deck.map((c) => c.id));
  let added = 0;
  analysis.plies.forEach((pa, i) => {
    const p = game.plies[i];
    if (p.color !== color || !["mistake", "blunder"].includes(pa.category) || !pa.bestUci) return;
    const id = epd(p.fenBefore);
    if (known.has(id)) return;
    const pos = analysis.positions[i];
    // Alternatives acceptées : 2e ligne si elle perd moins de 3 % de chances par rapport à la 1re.
    const solutions = [pa.bestUci];
    const second = pos.lines[1];
    if (second?.pv[0] && Math.abs(winFor(winPercent(pos.lines[0].ev), color) - winFor(winPercent(second.ev), color)) < 3) solutions.push(second.pv[0]);
    deck.push({
      id,
      fen: p.fenBefore,
      solutions,
      pv: pos.lines[0].pv.slice(0, 6),
      played: p.uci,
      category: pa.category,
      hint: pa.explanations?.[0]?.text ?? "",
      label: `${label ? label + " · " : ""}${p.moveNumber}${p.color === "w" ? "." : "…"} ${sanLocal(p.san)}`,
      box: 1,
      due: Date.now(),
    });
    known.add(id);
    added++;
  });
  saveDeck(deck);
  return added;
}

/** Cartes à revoir maintenant, les plus en retard d'abord. */
export function dueCards(now = Date.now()) {
  return loadDeck().filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
}

export function review(id, success) {
  const deck = loadDeck();
  const c = deck.find((x) => x.id === id);
  if (!c) return;
  c.box = success ? Math.min(5, c.box + 1) : 1;
  c.due = Date.now() + INTERVALS[c.box - 1]; // boîte n → délai n
  saveDeck(deck);
}

export function deckSummary() {
  const deck = loadDeck();
  const boxes = [0, 0, 0, 0, 0];
  for (const c of deck) boxes[c.box - 1]++;
  return { total: deck.length, due: deck.filter((c) => c.due <= Date.now()).length, boxes };
}

export function clearDeck() {
  saveDeck([]);
}
