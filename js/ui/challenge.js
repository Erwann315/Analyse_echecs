/**
 * Écran « À vous de jouer » : le site rejoue VOTRE partie, s'arrête aux moments décisifs et vous demande
 * « que jouez-vous ? » AVANT de révéler ce qu'en pense le moteur.
 *
 *   présentation → pour chaque moment : rejeu → question → réponse → bilan
 *
 * Le choix des moments est dans training/moments.js (fonction pure, testée) ; la saisie d'un coup dans
 * ui/boardInput.js (partagée avec l'Entraînement).
 */
import { $, h, mount, toast } from "../utils/dom.js";
import { store } from "../state/store.js";
import { Chess } from "../../vendor/chess.js";
import { renderBoard } from "../render/board.js";
import { attachMoveInput } from "./boardInput.js";
import { CATEGORIES } from "../core/classify.js";
import { moveLabel, sanLocal } from "../core/game.js";
import { pickMoments } from "../training/moments.js";
import { addFromAnalysis } from "../training/deck.js";
import { povSwitch, emptyState } from "./stats.js";
import { YOUR_PIECE } from "../core/tactics.js";
import { t } from "../i18n/index.js";

const REPLAY_MS = 700; // durée d'un demi-coup pendant le rejeu
const REPLAY_PLIES = 4; // on ne rejoue que les derniers coups avant le moment

/** État d'une partie de défi ; null = écran de présentation. */
let run = null;

export function initChallenge() {
  store.on((state, changed) => {
    if (changed.includes("route") && state.route !== "defi") stopTimer();
    // À chaque entrée sur l'écran, ou si la partie, l'analyse ou le camp changent : retour à la présentation.
    if (state.route === "defi" && changed.some((k) => ["route", "game", "analysis", "pov"].includes(k))) {
      stopTimer();
      run = null;
      render();
    }
  });
}

const stopTimer = () => run && clearInterval(run.timer);
const moment = () => run.moments[run.i];

function render() {
  const root = $("#challenge-root");
  const state = store.get();
  if (!state.game || !state.analysis) {
    return mount(root, emptyState(t("Rien à rejouer pour l'instant"), t("Analysez d'abord une partie : le défi se construit à partir de vos erreurs.")));
  }
  if (!run) return mount(root, intro(state));
  mount(root, run.phase === "summary" ? summary(state) : play(state));
}

/* ───────── Présentation ───────── */

function intro(state) {
  const moments = pickMoments(state.game, state.analysis, state.pov);
  const min = Math.max(1, Math.round(moments.length * 1.3));
  const side = state.pov === "w" ? t("les Blancs") : t("les Noirs");
  // La couleur est mise en gras au milieu d'une phrase : on coupe la phrase traduite autour d'un repère.
  const [before, after] = t("Vous jouez {side} :", { side: "\u0001" }).split("\u0001");
  return h("div", { class: "challenge-intro" },
    h("header", { class: "screen-head" },
      h("div", {},
        h("h1", { class: "display" }, t("À vous de jouer")),
        h("p", { class: "lede" }, t("Je rejoue votre partie et je m'arrête aux moments décisifs. Trouvez le bon coup avant que le moteur ne le révèle.")),
      ),
    ),
    h("div", { class: "card challenge-card" },
      h("p", {}, before, h("strong", {}, side), after),
      povSwitch(state),
      moments.length
        ? h("p", { class: "hint" }, (moments.length > 1 ? t("{n} moments à retrouver, environ {min} minutes.", { n: moments.length, min }) : t("{n} moment à retrouver, environ {min} minute.", { n: moments.length, min })))
        : h("p", { class: "hint" }, t("Aucun moment décisif pour ce camp : partie propre, ou trop courte. Essayez l'autre camp.")),
      h("button", { class: "btn btn-primary", type: "button", disabled: !moments.length, onClick: () => startRun(moments, state.pov) }, t("Commencer")),
    ),
  );
}

function startRun(moments, color) {
  run = { moments, i: 0, results: [], flipped: color === "b", phase: "replay", tries: 0, hinted: false, success: false, timer: 0 };
  beginMoment();
}

/* ───────── Un moment : rejeu → question → réponse ───────── */

function beginMoment() {
  const m = moment();
  stopTimer();
  Object.assign(run, { phase: "replay", tries: 0, hinted: false, success: false, chess: new Chess(m.fen), k: Math.max(0, m.index - REPLAY_PLIES) });
  render();
  run.timer = setInterval(stepReplay, REPLAY_MS);
}

function stepReplay() {
  if (run.k >= moment().index) return endReplay();
  run.k++;
  drawBoard();
  $("#challenge-replay-label").textContent = replayLabel();
}

function endReplay() {
  stopTimer();
  run.k = moment().index;
  run.phase = "ask";
  render();
}

function replayLabel() {
  const { game } = store.get();
  const p = game.plies[run.k - 1];
  return p ? moveLabel(p) : t("Position de départ");
}

function attempt(uci) {
  const m = moment();
  if (!m.solutions.some((s) => s.slice(0, 4) === uci.slice(0, 4))) {
    run.tries++;
    if (run.tries >= 2) return finish(false);
    toast(t("Pas tout à fait : il vous reste un essai."), { kind: "error" });
    return render();
  }
  run.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" });
  finish(true);
}

function finish(ok) {
  run.results.push({ ok, first: ok && run.tries === 0 && !run.hinted });
  run.success = ok;
  run.phase = "result";
  render();
}

function next() {
  if (run.i + 1 < run.moments.length) {
    run.i++;
    return beginMoment();
  }
  run.phase = "summary";
  render();
}

/* ───────── Affichage d'un moment ───────── */

function drawBoard() {
  const { game } = store.get();
  const m = moment();
  const opts = { flipped: run.flipped };
  if (run.phase === "replay") {
    const p = game.plies[run.k - 1];
    Object.assign(opts, { fen: p ? p.fenAfter : game.startFen, lastMove: p && { from: p.from, to: p.to }, animate: true });
  } else {
    const before = game.plies[m.index - 1]; // le coup adverse qui précède la question
    Object.assign(opts, { fen: run.chess.fen(), lastMove: before && { from: before.from, to: before.to } });
    if (run.phase === "ask") Object.assign(opts, { selected: run.input.selected(), dots: run.input.dots() });
    else if (run.success) opts.lastMove = { from: run.chess.history({ verbose: true }).at(-1).from, to: run.chess.history({ verbose: true }).at(-1).to };
    else opts.arrow = { from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4) };
  }
  renderBoard(run.boardHost, opts);
}

function play(state) {
  const m = moment();
  const side = m.fen.split(" ")[1] === "w" ? t("Les Blancs jouent") : t("Les Noirs jouent");
  run.boardHost = h("div", { class: "board train-board" });
  run.input = attachMoveInput(run.boardHost, { chess: () => run.chess, flipped: () => run.flipped, enabled: () => run.phase === "ask", solutions: () => moment().solutions, onMove: attempt, onChange: drawBoard });

  const dots = h("div", { class: "challenge-dots", role: "img", "aria-label": t("Moment {i} sur {n}", { i: run.i + 1, n: run.moments.length }) },
    run.moments.map((_, j) => h("span", { class: "dot", dataset: { state: j < run.results.length ? (run.results[j].ok ? "ok" : "ko") : j === run.i ? "now" : "todo" } })),
  );

  const panel = h("aside", { class: "card train-panel", "aria-live": "polite" }, dots, ...panelBody(state, m, side));
  const view = h("div", { class: "train-layout" }, h("div", { class: "train-board-wrap" }, run.boardHost), panel);
  queueMicrotask(drawBoard); // après l'insertion dans la page
  return view;
}

function panelBody(state, m, side) {
  const { game } = state;
  const played = moveLabel(game.plies[m.index]);
  const cat = CATEGORIES[m.category].label.toLowerCase();
  const catVars = { played, cat };

  if (run.phase === "replay") {
    return [
      h("h2", { class: "display" }, t("Rejeu de la partie…")),
      h("p", { class: "hint", id: "challenge-replay-label" }, replayLabel()),
      h("button", { class: "btn btn-ghost", type: "button", onClick: endReplay }, t("Passer le rejeu")),
    ];
  }

  if (run.phase === "ask") {
    const piece = YOUR_PIECE[run.chess.get(m.bestUci.slice(0, 2))?.type] ?? t("votre pièce");
    return [
      h("h2", { class: "display" }, t("Que jouez-vous ?")),
      h("p", { class: "hint" }, t("{side}. Cliquez sur une pièce, puis sur sa case d'arrivée. Aucun indice du moteur pour l'instant.", { side })),
      run.hinted ? h("p", { class: "train-hint" }, t("Indice : jouez {piece}.", { piece })) : null,
      h("div", { class: "row" },
        h("button", { class: "btn btn-ghost", type: "button", disabled: run.hinted, onClick: () => { run.hinted = true; render(); } }, t("Un indice")),
        h("button", { class: "btn btn-ghost", type: "button", onClick: () => finish(false) }, t("Voir la réponse")),
      ),
    ];
  }

  // Réponse : succès ou échec
  const line = m.bestPvSan.length > 1 ? h("p", { class: "insight-pv" }, t("Suite : {line}", { line: m.bestPvSan.map(sanLocal).join(" ") })) : null;
  const action = h("button", { class: "btn btn-primary", type: "button", onClick: next }, run.i + 1 < run.moments.length ? t("Moment suivant") : t("Voir le bilan"));
  if (run.success) {
    return [
      h("h2", { class: "display" }, run.results.at(-1).first ? t("Trouvé du premier coup !") : t("Trouvé !")),
      h("p", {}, m.kind === "fix"
        ? t("Dans la partie, vous aviez joué {played} ({cat}). Cette fois, vous avez trouvé le bon coup.", catVars)
        : t("C'est bien le coup de la partie : {played} ({cat}).", catVars)),
      line, action,
    ];
  }
  return [
    h("h2", { class: "display" }, m.bestSan ? t("Le meilleur coup était {move}", { move: sanLocal(m.bestSan) }) : t("Le meilleur coup était autre")),
    h("p", {}, t("Dans la partie : {played} ({cat}).", catVars), m.mateMissed ? " " + t("Un mat forcé était possible.") : ""),
    ...m.explanations.map((e) => h("p", { class: "insight-why" }, e.text)),
    line, action,
  ];
}

/* ───────── Bilan ───────── */

function summary(state) {
  const { game, analysis, pov } = state;
  const found = run.results.filter((r) => r.ok).length;
  const total = run.moments.length;
  const verdict = found === total ? t("Sans faute : vous avez tout retrouvé.") : found === 0 ? t("Aucun cette fois : c'est ce qu'il y a à travailler.") : t("Il reste de la marge sur les moments que vous avez manqués.");
  const label = (pov === "w" ? game.headers.White : game.headers.Black) || "";

  return h("div", { class: "challenge-intro" },
    h("header", { class: "screen-head" }, h("div", {}, h("h1", { class: "display" }, t("Bilan")))),
    h("div", { class: "card challenge-card" },
      h("p", { class: "score-big num" }, `${found} / ${total}`),
      h("p", {}, verdict),
      h("ul", { class: "plain-list" }, run.moments.map((m, j) =>
        h("li", {}, `${run.results[j].ok ? "✓" : "✗"}  ${moveLabel(game.plies[m.index])}`, h("span", { class: "hint" }, CATEGORIES[m.category].label)))),
      h("div", { class: "row" },
        h("button", { class: "btn btn-primary", type: "button", onClick: () => {
          const n = addFromAnalysis(game, analysis, pov, label);
          toast(n > 1 ? t("{n} positions ajoutées à l'entraînement.", { n }) : n ? t("{n} position ajoutée à l'entraînement.", { n }) : t("Ces erreurs sont déjà dans votre paquet d'entraînement."));
        } }, t("Ajouter mes erreurs à l'entraînement")),
        h("button", { class: "btn btn-ghost", type: "button", onClick: () => { run = null; render(); } }, t("Rejouer le défi")),
        h("a", { class: "btn btn-ghost", href: "#/analyse" }, t("Retour à l'analyse")),
      ),
    ),
  );
}
