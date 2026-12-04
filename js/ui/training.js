/**
 * Écran Entraînement : rejouer les positions de SES PROPRES erreurs.
 * Cliquer une pièce, puis sa case d'arrivée. Indices progressifs :
 *   1) le motif tactique  2) la pièce à jouer  3) la case d'arrivée.
 */
import { $, h, mount, toast } from "../utils/dom.js";
import { store } from "../state/store.js";
import { Chess } from "../../vendor/chess.js";
import { renderBoard } from "../render/board.js";
import { attachMoveInput } from "./boardInput.js";
import { sanLocal, pvToSan, uciToSan } from "../core/game.js";
import { YOUR_PIECE } from "../core/tactics.js";
import { t } from "../i18n/index.js";
import { addFromAnalysis, dueCards, review, deckSummary, clearDeck } from "../training/deck.js";

let queue = [];
let card = null;
let chess = null;
let hintLevel = 0;
let solved = false;
let failedOnce = false;

export function initTraining() {
  store.on((state, changed) => {
    if (changed.includes("route") && state.route === "entrainement") start();
  });
}

function start() {
  queue = dueCards();
  next();
}

function next() {
  card = queue.shift() ?? null;
  hintLevel = 0;
  solved = false;
  failedOnce = false;
  chess = card ? new Chess(card.fen) : null;
  render();
}

function render() {
  const root = $("#training-root");
  const sum = deckSummary();
  const deckVars = { total: sum.total, due: sum.due, boxes: sum.boxes.join(" / ") };
  const state = store.get();

  const addButtons = h("div", { class: "row" },
    state.analysis
      ? h("button", { class: "btn btn-ghost", type: "button", onClick: () => {
          const n = addFromAnalysis(state.game, state.analysis, state.pov, (state.pov === "w" ? state.game.headers.White : state.game.headers.Black) || "");
          toast(n > 1 ? t("{n} positions ajoutées à l'entraînement.", { n }) : n ? t("{n} position ajoutée à l'entraînement.", { n }) : t("Aucune nouvelle erreur à ajouter pour ce joueur."));
          start();
        } }, t("＋ Erreurs de la partie en cours"))
      : null,
    state.profile?.analyzed?.length
      ? h("button", { class: "btn btn-ghost", type: "button", onClick: () => {
          let n = 0;
          state.profile.analyzed.forEach((a, k) => (n += addFromAnalysis(a.game, a.analysis, a.color, t("Partie {n}", { n: k + 1 }))));
          toast(n > 1 ? t("{n} positions ajoutées depuis votre profil.", { n }) : t("{n} position ajoutée depuis votre profil.", { n }));
          start();
        } }, t("＋ Erreurs de mon profil"))
      : null,
    sum.total ? h("button", { class: "btn btn-ghost", type: "button", onClick: () => { if (confirm(t("Vider tout le paquet d'entraînement ? Cette action est définitive."))) { clearDeck(); start(); } } }, t("Vider le paquet")) : null,
  );

  const head = h("header", { class: "screen-head" },
    h("div", {},
      h("h1", { class: "display" }, t("Rejouez vos erreurs")),
      h("p", { class: "hint" }, sum.total > 1
        ? t("{total} positions dans le paquet · {due} à revoir maintenant · boîtes {boxes}", deckVars)
        : t("{total} position dans le paquet · {due} à revoir maintenant · boîtes {boxes}", deckVars)),
    ),
    addButtons,
  );

  if (!card) {
    return mount(root, head, h("div", { class: "card empty-train" },
      h("h3", {}, sum.total ? t("Tout est révisé pour l'instant 🎉") : t("Votre paquet est vide")),
      h("p", { class: "hint" }, sum.total
        ? t("Les positions reviendront selon la répétition espacée : 1 jour, 3 jours, 1 semaine… Ajoutez de nouvelles parties pour vous entraîner davantage.")
        : t("Analysez une partie puis cliquez « ＋ Erreurs de la partie en cours » : chaque erreur ou gaffe devient un exercice.")),
    ));
  }

  // Tout ce qui décrit l'EXERCICE se lit dans card.fen, pas dans `chess` :
  // une fois le coup joué, chess.turn() change de camp (l'échiquier se retournerait).
  const turn = card.fen.split(" ")[1];
  const flipped = turn === "b";
  const boardHost = h("div", { class: "board train-board" });
  const hint1 = hintLevel >= 1 ? (card.hint || t("Cherchez le coup le plus actif : échecs, prises, menaces.")) : null;
  const sol = card.solutions[0];
  const solPiece = new Chess(card.fen).get(sol.slice(0, 2))?.type;
  const heading = turn === "w" ? t("Les Blancs jouent et trouvent le meilleur coup") : t("Les Noirs jouent et trouvent le meilleur coup");

  mount(root, head,
    h("div", { class: "train-layout" },
      h("div", { class: "train-board-wrap" }, boardHost),
      h("aside", { class: "card train-panel" },
        h("p", { class: "eyebrow" }, card.label),
        h("h2", { class: "display" }, solved ? t("Bien joué !") : heading),
        h("p", { class: "hint" }, card.category === "blunder"
          ? t("Dans la partie, {move} était une gaffe.", { move: sanLocal(san(card.fen, card.played)) })
          : t("Dans la partie, {move} était une erreur.", { move: sanLocal(san(card.fen, card.played)) })),
        hint1 ? h("p", { class: "train-hint" }, "💡 ", hint1) : null,
        hintLevel >= 2 ? h("p", { class: "train-hint" }, `💡 ${t("Jouez {piece}.", { piece: YOUR_PIECE[solPiece] ?? t("votre pièce") })}`) : null,
        solved ? h("p", { class: "insight-pv" }, t("Suite : {line}", { line: pvToSan(card.fen, card.pv, 6).map(sanLocal).join(" ") })) : null,
        h("div", { class: "row" },
          solved
            ? h("button", { class: "btn btn-primary", type: "button", onClick: next }, queue.length ? t("Suivant ({n})", { n: queue.length }) : t("Terminer"))
            : [
                h("button", { class: "btn btn-ghost", type: "button", disabled: hintLevel >= 3, onClick: () => { hintLevel++; failedOnce = true; render(); } }, hintLevel >= 3 ? t("Plus d'indice") : t("Indice {i}/3", { i: hintLevel + 1 })),
                h("button", { class: "btn btn-ghost", type: "button", onClick: () => { failedOnce = true; reveal(); } }, t("Voir la solution")),
              ],
        ),
      ),
    ),
  );

  const input = attachMoveInput(boardHost, { chess: () => chess, flipped: () => flipped, enabled: () => !solved, solutions: () => card.solutions, onMove: attempt, onChange: () => draw() });
  const draw = () =>
    renderBoard(boardHost, {
      fen: chess.fen(),
      flipped,
      selected: input.selected(),
      dots: input.dots(),
      hintSquare: hintLevel >= 3 && !solved ? sol.slice(2, 4) : hintLevel >= 2 && !solved ? sol.slice(0, 2) : null,
      lastMove: solved ? { from: sol.slice(0, 2), to: sol.slice(2, 4) } : null,
    });
  draw();
}

function attempt(uci) {
  if (card.solutions.some((s) => s.slice(0, 4) === uci.slice(0, 4))) {
    review(card.id, !failedOnce);
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" });
    solved = true;
    toast(failedOnce ? t("Trouvé ! Cette position reviendra bientôt.") : t("Parfait, du premier coup !"));
    render();
  } else {
    failedOnce = true;
    toast(t("{move} n'est pas le meilleur coup. Réessayez.", { move: sanLocal(san(card.fen, uci)) }), { kind: "error" });
    render();
  }
}

function reveal() {
  review(card.id, false);
  const sol = card.solutions[0];
  try {
    chess.move({ from: sol.slice(0, 2), to: sol.slice(2, 4), promotion: sol[4] || "q" });
  } catch {
    /* position déjà modifiée : on affiche simplement la solution */
  }
  solved = true;
  render();
}

/** SAN d'un coup UCI, ou l'UCI brut si la conversion échoue. */
const san = (fen, uci) => uciToSan(fen, uci) ?? uci;
