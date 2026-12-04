/**
 * Pilote de Stockfish 19 (variante « lite single-thread », 1,9 Mo).
 *
 * Stockfish tourne dans un Web Worker : le calcul ne bloque jamais l'UI.
 * On lui parle en UCI (protocole texte standard des moteurs d'échecs) :
 *     → "position fen <fen>"   → "go depth 14"
 *     ← "info depth 14 multipv 1 score cp 32 pv e2e4 e7e5 …"
 *     ← "bestmove e2e4"
 *
 * Les requêtes sont mises en FILE : une seule analyse à la fois, dans
 * l'ordre. `cancel(owner)` retire de la file les requêtes de ce
 * propriétaire (et interrompt son calcul en cours) sans toucher aux autres :
 * annuler l'analyse d'une partie ne casse pas l'analyse en lot du profil.
 * `cancel()` sans argument vide tout.
 */

import { looksLikeFen, isUci } from "../utils/validate.js";
import { t } from "../i18n/index.js";

const ENGINE_URL = new URL("../../vendor/stockfish/stockfish-19-lite-single.js", import.meta.url);

/**
 * @typedef {Object} EngineLine
 * @property {number} multipv     1 = meilleure ligne
 * @property {number} depth
 * @property {number|null} cp     centipions, point de vue du CAMP AU TRAIT
 * @property {number|null} mate   mat en N (négatif = on se fait mater)
 * @property {string[]} pv        variante principale en UCI
 *
 * @typedef {Object} EngineResult
 * @property {EngineLine[]} lines
 * @property {string|null} bestmove
 */

/** Durée maximale d'une recherche avant un « stop » forcé (profondeur 18 sur un vieux PC ≈ 10 s). */
const JOB_TIMEOUT_MS = 45_000;

export class Engine {
  constructor() {
    this.worker = null;
    this.ready = null;
    this.queue = [];
    this.current = null;
    this.listeners = new Set(); // (msg) => void, pour le débogage
  }

  /** Démarre le worker (idempotent). */
  init() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      try {
        this.worker = new Worker(ENGINE_URL);
      } catch (e) {
        reject(new Error(t("Impossible de démarrer Stockfish : {detail}", { detail: e.message })));
        return;
      }
      const onBoot = (e) => {
        if (e.data === "uciok") {
          this.send("setoption name Hash value 32");
          this.send("isready");
        } else if (e.data === "readyok") {
          this.worker.removeEventListener("message", onBoot);
          this.worker.addEventListener("message", (ev) => this.#onMessage(ev.data));
          resolve();
        }
      };
      this.worker.addEventListener("message", onBoot);
      this.worker.addEventListener("error", (e) => {
        const err = new Error(t("Stockfish : {detail}", { detail: e.message || t("erreur") }));
        reject(err); // sans effet si le moteur avait déjà démarré…
        this.#crash(err); // …donc on libère aussi la tâche en cours et la file
      });
      this.send("uci");
    });
    this.ready.catch(() => (this.ready = null)); // un démarrage raté ne doit pas bloquer tout nouvel essai
    return this.ready;
  }

  send(cmd) {
    if (/[\r\n]/.test(cmd)) throw new Error(t("Commande UCI invalide")); // jamais deux commandes en une
    this.worker.postMessage(cmd);
  }

  /**
   * Analyse une position.
   * @param {string} fen
   * @param {{depth?: number, nodes?: number, multipv?: number, owner?: any, moves?: string[]}} opts
   *        owner : jeton libre (ex. l'AbortSignal de l'appelant) pour cancel(owner)
   *        moves : coups UCI joués DEPUIS `fen` pour atteindre la position. Indispensable
   *                pour que Stockfish voie les répétitions (nulle par triple répétition).
   * @returns {Promise<EngineResult>}
   */
  analyse(fen, { depth = 14, nodes, multipv = 1, owner = null, moves = [] } = {}) {
    // Tout ce qui part vers Stockfish est vérifié ICI, avant la file : une position piégée (FEN suivie d'une
    // commande « quit » sur une 2e ligne, par exemple) est refusée net.
    if (!looksLikeFen(fen) || !moves.every(isUci) || !Number.isInteger(depth) || !Number.isInteger(multipv)) {
      return Promise.reject(new Error(t("Position invalide : analyse refusée.")));
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ fen, moves, depth, nodes, multipv, owner, resolve, reject, lines: new Map() });
      this.#pump();
    });
  }

  /** Retire de la file les requêtes de `owner` (toutes si absent) et stoppe son calcul en cours. */
  cancel(owner) {
    const mine = (job) => owner === undefined || job.owner === owner;
    for (const job of this.queue.filter(mine)) job.reject(new DOMException(t("Analyse annulée"), "AbortError"));
    this.queue = this.queue.filter((job) => !mine(job));
    if (this.current && mine(this.current)) {
      this.current.cancelled = true;
      this.send("stop");
    }
  }

  async #pump() {
    if (this.current || !this.queue.length) return;
    try {
      await this.init();
    } catch (e) {
      return this.#crash(e); // les demandes en attente reçoivent l'erreur au lieu d'attendre indéfiniment
    }
    if (this.current || !this.queue.length) return;
    const job = (this.current = this.queue.shift());
    this.send(`setoption name MultiPV value ${job.multipv}`);
    this.send(`position fen ${job.fen}${job.moves.length ? " moves " + job.moves.join(" ") : ""}`);
    this.send(job.nodes ? `go nodes ${job.nodes}` : `go depth ${job.depth}`);
    // Garde-fou : une recherche ne doit jamais bloquer l'app indéfiniment.
    job.timer = setTimeout(() => this.current === job && this.send("stop"), JOB_TIMEOUT_MS);
  }

  /** Le Worker a planté : on rejette tout et on repartira sur un moteur neuf. */
  #crash(err) {
    const pending = [this.current, ...this.queue].filter(Boolean);
    this.current = null;
    this.queue = [];
    for (const job of pending) {
      clearTimeout(job.timer);
      job.reject(err);
    }
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
  }

  #onMessage(line) {
    for (const fn of this.listeners) fn(line);
    const job = this.current;
    if (!job || typeof line !== "string") return;

    if (line.startsWith("info") && line.includes(" pv ")) {
      const parsed = parseInfo(line);
      if (parsed) job.lines.set(parsed.multipv, parsed);
    } else if (line.startsWith("bestmove")) {
      clearTimeout(job.timer);
      this.current = null;
      if (job.cancelled) {
        job.reject(new DOMException(t("Analyse annulée"), "AbortError"));
      } else {
        const best = line.split(" ")[1];
        job.resolve({
          lines: [...job.lines.values()].sort((a, b) => a.multipv - b.multipv),
          bestmove: best && best !== "(none)" ? best : null,
        });
      }
      this.#pump();
    }
  }

  terminate() {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
  }
}

/** Analyse une ligne « info … » d'UCI. */
export function parseInfo(line) {
  const tok = line.split(" ");
  const get = (name) => {
    const i = tok.indexOf(name);
    return i >= 0 ? tok[i + 1] : undefined;
  };
  // Les lignes « lowerbound/upperbound » sont provisoires : on les ignore.
  if (tok.includes("lowerbound") || tok.includes("upperbound")) return null;
  const si = tok.indexOf("score");
  if (si < 0) return null;
  const kind = tok[si + 1];
  const val = Number(tok[si + 2]);
  const pvIdx = tok.indexOf("pv");
  return {
    multipv: Number(get("multipv") || 1),
    depth: Number(get("depth") || 0),
    cp: kind === "cp" ? val : null,
    mate: kind === "mate" ? val : null,
    pv: pvIdx >= 0 ? tok.slice(pvIdx + 1) : [],
  };
}

/** Instance partagée par toute l'application. */
export const engine = new Engine();
