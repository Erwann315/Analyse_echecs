/**
 * Historique local des parties analysées (10 dernières), pour les rouvrir
 * en un clic depuis l'accueil. L'analyse elle-même est retrouvée
 * instantanément grâce au cache d'évaluations (IndexedDB).
 */
import { readJson, isObj, str, num, oneOf } from "./validate.js";
import { t } from "../i18n/index.js";

const KEY = "analyse:history";

const RESULTS = ["1-0", "0-1", "1/2-1/2", "*"];

/** Entrée relue du stockage → entrée propre, ou null (donnée non fiable). */
function cleanEntry(x) {
  if (!isObj(x) || typeof x.pgn !== "string" || x.pgn.length > 200_000) return null;
  return {
    id: str(String(x.id ?? ""), 40, "?"),
    pgn: x.pgn,
    source: oneOf(x.source, ["pgn", "chesscom", "lichess"], "pgn"),
    pov: oneOf(x.pov, ["w", "b"], "w"),
    white: str(x.white, 100, t("Blancs")),
    black: str(x.black, 100, t("Noirs")),
    result: oneOf(x.result, RESULTS, "*"),
    accW: num(x.accW, 0, 100, null),
    accB: num(x.accB, 0, 100, null),
    at: num(x.at, 0, 8.64e15, 0),
  };
}

export function loadHistory() {
  const raw = readJson(KEY, []);
  return Array.isArray(raw) ? raw.slice(0, 10).map(cleanEntry).filter(Boolean) : [];
}

export function addToHistory(game, analysis, pov) {
  const list = loadHistory().filter((x) => x.id !== game.id);
  list.unshift({
    id: game.id,
    pgn: game.pgn,
    source: game.source,
    pov,
    white: game.headers.White || t("Blancs"),
    black: game.headers.Black || t("Noirs"),
    result: game.headers.Result || "*",
    accW: analysis.accuracy.w,
    accB: analysis.accuracy.b,
    at: Date.now(),
  });
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 10)));
  } catch {
    /* ignore */
  }
}
