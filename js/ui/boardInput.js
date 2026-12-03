/**
 * Saisie d'un coup à la souris ou au doigt : un clic sur une pièce, puis un clic sur sa case d'arrivée.
 * Partagée par l'Entraînement et « À vous de jouer » (une seule logique, un seul endroit à corriger).
 *
 * Les valeurs qui changent d'un affichage à l'autre (position, orientation…) sont passées sous forme de
 * fonctions, lues au moment du clic.
 *
 * @param {HTMLElement} host   l'élément qui contient l'échiquier
 * @param {{
 *   chess: () => import("../../vendor/chess.js").Chess,   position courante
 *   flipped: () => boolean,                               échiquier retourné ?
 *   enabled: () => boolean,                               la saisie est-elle ouverte ?
 *   solutions?: () => string[],                           coups attendus (sert à choisir la pièce de promotion)
 *   onMove: (uci: string) => void,                        un coup légal a été saisi
 *   onChange: () => void,                                 la sélection a changé : redessiner
 * }} o
 */
import { squareFromEvent } from "../render/board.js";

export function attachMoveInput(host, o) {
  let selected = null;

  host.addEventListener("click", (e) => {
    if (!o.enabled()) return;
    const sq = squareFromEvent(host, e, o.flipped());
    if (!sq) return;
    const chess = o.chess();

    if (selected && sq !== selected) {
      const legal = chess.moves({ square: selected, verbose: true }).find((m) => m.to === sq);
      if (legal) {
        // Promotion : les cases sont déjà choisies, il ne reste que la pièce. On prend celle de la solution
        // si les cases correspondent (sous-promotion en cavalier possible), sinon la dame.
        const promo = legal.promotion ? o.solutions?.().find((s) => s.slice(0, 4) === selected + sq)?.[4] || "q" : "";
        const uci = selected + sq + promo;
        selected = null;
        return o.onMove(uci);
      }
    }
    selected = chess.get(sq)?.color === chess.turn() && sq !== selected ? sq : null;
    o.onChange();
  });

  return {
    /** Case sélectionnée (ou null). */
    selected: () => selected,
    /** Cases d'arrivée possibles de la pièce sélectionnée. */
    dots: () => (selected ? o.chess().moves({ square: selected, verbose: true }).map((m) => m.to) : []),
  };
}
