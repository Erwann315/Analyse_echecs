/**
 * État central de l'application (pattern « store » minimal, sans framework).
 *
 *   store.get()            → l'état courant (objet gelé en surface)
 *   store.set({ ply: 3 })  → fusionne et prévient les abonnés
 *   store.on(fn)           → fn(state, changedKeys) à chaque changement
 *
 * Les vues ne se parlent jamais directement : elles lisent l'état et
 * réagissent à ses changements. Cela rend chaque module testable seul.
 */
import { loadSettings, saveSettings, defaultDepth } from "../utils/storage.js";
import { t } from "../i18n/index.js";

const DEFAULT_SETTINGS = { style: "laiton", theme: null, depth: defaultDepth(), notify: false, board: "style", boardLight: "#F0D9B5", boardDark: "#B58863" };

let state = Object.freeze({
  route: "accueil",
  /** @type {import("../core/game.js").GameRecord|null} */
  game: null,
  /** @type {import("../core/analyzer.js").Analysis|null} */
  analysis: null,
  ply: 0,            // 0 = position initiale, n = après le n-ième demi-coup
  flipped: false,
  pov: "w",          // point de vue des statistiques et du coach : "w" | "b"
  /** Profil multi-parties : { user, platform, games: RemoteGame[], analyzed: {game, analysis}[] } */
  profile: null,
  engine: { busy: false, label: t("en veille") },
  settings: { ...DEFAULT_SETTINGS, ...loadSettings() },
});

const listeners = new Set();

export const store = {
  get: () => state,

  set(patch) {
    const changed = Object.keys(patch).filter((k) => state[k] !== patch[k]);
    if (!changed.length) return;
    state = Object.freeze({ ...state, ...patch });
    if (changed.includes("settings")) saveSettings(state.settings);
    // Un écran qui plante ne doit pas empêcher les autres d'être prévenus.
    for (const fn of listeners) {
      try {
        fn(state, changed);
      } catch (e) {
        console.error(e);
      }
    }
  },

  /** Raccourci pour modifier un seul réglage. */
  setSetting(key, value) {
    store.set({ settings: { ...state.settings, [key]: value } });
  },

  on(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
