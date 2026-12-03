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
import { sanFr, pvToSan, uciToSan, PIECE_FR } from "../core/game.js";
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
  const state = store.get();

  const addButtons = h("div", { class: "row" },
    state.analysis
      ? h("button", { class: "btn btn-ghost", type: "button", onClick: () => {
          const n = addFromAnalysis(state.game, state.analysis, state.pov, (state.pov === "w" ? state.game.headers.White : state.game.headers.Black) || "");
          toast(n ? `${n} position${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""} à l'entraînement.` : "Aucune nouvelle erreur à ajouter pour ce joueur.");
          start();
        } }, "＋ Erreurs de la partie en cours")
      : null,
    state.profile?.analyzed?.length
      ? h("button", { class: "btn btn-ghost", type: "button", onClick: () => {
          let n = 0;
          state.profile.analyzed.forEach((a, k) => (n += addFromAnalysis(a.game, a.analysis, a.color, `Partie ${k + 1}`)));
          toast(`${n} position${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""} depuis votre profil.`);
          start();
        } }, "＋ Erreurs de mon profil")
      : null,
    sum.total ? h("button", { class: "btn btn-ghost", type: "button", onClick: () => { if (confirm("Vider tout le paquet d'entraînement ? Cette action est définitive.")) { clearDeck(); start(); } } }, "Vider le paquet") : null,
  );

  const head = h("header", { class: "screen-head" },
    h("div", {},
      h("h1", { class: "display" }, "Rejouez vos erreurs"),
      h("p", { class: "hint" }, `${sum.total} position${sum.total > 1 ? "s" : ""} dans le paquet · ${sum.due} à revoir maintenant · boîtes ${sum.boxes.join(" / ")}`),
    ),
    addButtons,
  );

  if (!card) {
    return mount(root, head, h("div", { class: "card empty-train" },
      h("h3", {}, sum.total ? "Tout est révisé pour l'instant 🎉" : "Votre paquet est vide"),
      h("p", { class: "hint" }, sum.total
        ? "Les positions reviendront selon la répétition espacée : 1 jour, 3 jours, 1 semaine… Ajoutez de nouvelles parties pour vous entraîner davantage."
        : "Analysez une partie puis cliquez « ＋ Erreurs de la partie en cours » : chaque erreur ou gaffe devient un exercice."),
    ));
  }

  // Tout ce qui décrit l'EXERCICE se lit dans card.fen, pas dans `chess` :
  // une fois le coup joué, chess.turn() change de camp (l'échiquier se retournerait).
  const turn = card.fen.split(" ")[1];
  const flipped = turn === "b";
  const boardHost = h("div", { class: "board train-board" });
  const hint1 = hintLevel >= 1 ? (card.hint || "Cherchez le coup le plus actif : échecs, prises, menaces.") : null;
  const sol = card.solutions[0];
  const solPiece = new Chess(card.fen).get(sol.slice(0, 2))?.type;
  const fenTurn = turn === "w" ? "Les Blancs" : "Les Noirs";

  mount(root, head,
    h("div", { class: "train-layout" },
      h("div", { class: "train-board-wrap" }, boardHost),
      h("aside", { class: "card train-panel" },
        h("p", { class: "eyebrow" }, card.label),
        h("h2", { class: "display" }, solved ? "Bien joué !" : `${fenTurn} jouent et trouvent le meilleur coup`),
        h("p", { class: "hint" }, `Dans la partie, ${sanFr(san(card.fen, card.played))} était ${card.category === "blunder" ? "une gaffe" : "une erreur"}.`),
        hint1 ? h("p", { class: "train-hint" }, "💡 ", hint1) : null,
        hintLevel >= 2 ? h("p", { class: "train-hint" }, `💡 Jouez votre ${PIECE_FR[solPiece] ?? "pièce"}.`) : null,
        solved ? h("p", { class: "insight-pv" }, "Suite : " + pvToSan(card.fen, card.pv, 6).map(sanFr).join(" ")) : null,
        h("div", { class: "row" },
          solved
            ? h("button", { class: "btn btn-primary", type: "button", onClick: next }, queue.length ? `Suivant (${queue.length})` : "Terminer")
            : [
                h("button", { class: "btn btn-ghost", type: "button", disabled: hintLevel >= 3, onClick: () => { hintLevel++; failedOnce = true; render(); } }, hintLevel >= 3 ? "Plus d'indice" : `Indice ${hintLevel + 1}/3`),
                h("button", { class: "btn btn-ghost", type: "button", onClick: () => { failedOnce = true; reveal(); } }, "Voir la solution"),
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
    toast(failedOnce ? "Trouvé ! Cette position reviendra bientôt." : "Parfait, du premier coup !");
    render();
  } else {
    failedOnce = true;
    toast(`${sanFr(san(card.fen, uci))} n'est pas le meilleur coup. Réessayez.`, { kind: "error" });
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
