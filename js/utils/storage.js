/**
 * Stockage local.
 *  - Réglages : localStorage (petit, synchrone).
 *  - Cache d'évaluations Stockfish : IndexedDB (gros volume, asynchrone).
 * Tout reste sur l'appareil. Chaque accès est protégé par try/catch :
 * en navigation privée le stockage peut être indisponible, l'app doit
 * continuer à fonctionner (simplement sans mémoire).
 */

import { readJson, isObj, oneOf, bool } from "./validate.js";
import { STYLES } from "./fonts.js";
import { BOARD_IDS, HEX } from "./boardThemes.js";

const SETTINGS_KEY = "analyse:settings";

/** Express par défaut sur un appareil tactile (souvent plus lent et sur batterie), Standard sinon. */
export const defaultDepth = () => (matchMedia?.("(pointer: coarse)").matches ? "express" : "standard");

export function loadSettings() {
  // Les réglages relus sont NON FIABLES : on ne garde que des valeurs connues.
  const s = readJson(SETTINGS_KEY, {});
  if (!isObj(s)) return {};
  return {
    style: oneOf(s.style, STYLES, "laiton"),
    theme: oneOf(s.theme, ["dark", "light", null], null),
    depth: oneOf(s.depth, ["express", "fast", "standard", "deep"], defaultDepth()),
    lang: oneOf(s.lang, ["fr", "en", "es", null], null), // null : langue du navigateur
    notify: bool(s.notify, false),
    board: oneOf(s.board, BOARD_IDS, "style"),
    boardLight: typeof s.boardLight === "string" && HEX.test(s.boardLight) ? s.boardLight : "#F0D9B5",
    boardDark: typeof s.boardDark === "string" && HEX.test(s.boardDark) ? s.boardDark : "#B58863",
  };
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* stockage indisponible : on ignore */
  }
}

/** Efface TOUT ce qu'Analysé garde sur l'appareil : réglages, historique, entraînement, vidéo, cache d'analyses. */
export async function wipeAllData() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("analyse:")) localStorage.removeItem(k);
  } catch {
    /* stockage indisponible : rien à effacer */
  }
  await new Promise((done) => {
    try {
      const rq = indexedDB.deleteDatabase(DB_NAME);
      rq.onsuccess = rq.onerror = rq.onblocked = done;
    } catch {
      done();
    }
  });
}

/* ───────────── Cache d'évaluations (IndexedDB) ───────────── */

const DB_NAME = "analyse";
const DB_VERSION = 1;
const STORE = "evals";
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => {
        // « Effacer mes données » depuis un autre onglet : on libère la base au lieu de bloquer la suppression.
        req.result.onversionchange = () => {
          req.result.close();
          dbPromise = null;
        };
        resolve(req.result);
      };
      req.onerror = req.onblocked = () => resolve(null); // sans cache plutôt que figé
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** Lit une évaluation mise en cache (ou null). */
export async function cacheGet(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE).objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Écrit une évaluation (fire-and-forget). */
export async function cachePut(key, value) {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
  } catch {
    /* quota plein, etc. : sans gravité */
  }
}
