/**
 * Échiquier en SVG (écran d'analyse).
 *
 * Pourquoi SVG ? Net à toutes les tailles, stylable en CSS (les couleurs
 * des cases suivent le thème), accessible, et chaque pièce est un élément
 * qu'on peut animer individuellement.
 *
 * Repère : viewBox 0 0 80 80, une case = 10 unités.
 */
import { s } from "../utils/dom.js";
import { CATEGORIES } from "../core/classify.js";
import { t } from "../i18n/index.js";

const FILES = "abcdefgh";
export const PIECE_URL = (color, type) => new URL(`../../assets/pieces/${color}${type.toUpperCase()}.svg`, import.meta.url).href;

/** Variable CSS de couleur associée à une catégorie. */
export const catColorVar = (cat) => `var(--mv-${cat === "great" ? "brilliant" : cat})`;

/** Case « e4 » → coordonnées (x, y) du coin haut-gauche. */
function squareXY(square, flipped) {
  const f = FILES.indexOf(square[0]);
  const r = Number(square[1]) - 1;
  return flipped ? { x: (7 - f) * 10, y: r * 10 } : { x: f * 10, y: (7 - r) * 10 };
}

/** Lit la partie « placement » d'une FEN → liste de pièces. */
export function piecesFromFen(fen) {
  const out = [];
  fen.split(" ")[0].split("/").forEach((row, ri) => {
    let fi = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) fi += Number(ch);
      else {
        out.push({ square: FILES[fi] + (8 - ri), color: ch === ch.toUpperCase() ? "w" : "b", type: ch.toLowerCase() });
        fi++;
      }
    }
  });
  return out;
}

/**
 * Dessine l'échiquier.
 * @param {HTMLElement} host
 * @param {Object} o
 * @param {string} o.fen
 * @param {boolean} [o.flipped]
 * @param {{from:string,to:string}} [o.lastMove]   cases surlignées
 * @param {{from:string,to:string}} [o.arrow]      flèche (meilleur coup)
 * @param {{square:string,category:string}} [o.badge]
 * @param {boolean} [o.animate]                    fait glisser la pièce de lastMove.from → to
 * @param {string} [o.selected]                    case sélectionnée (entraînement)
 * @param {string[]} [o.dots]                      cases jouables (entraînement)
 * @param {string} [o.hintSquare]                  case mise en évidence par un indice
 */
export function renderBoard(host, o) {
  const flipped = Boolean(o.flipped);
  const svg = s("svg", { viewBox: "0 0 80 80", role: "img", "aria-label": t("Échiquier : {fen}", { fen: o.fen }) });

  // Cases + coordonnées
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const light = (r + f) % 2 === 0;
      svg.append(s("rect", { x: f * 10, y: r * 10, width: 10, height: 10, class: light ? "sq-light" : "sq-dark" }));
    }
  }
  for (let i = 0; i < 8; i++) {
    const file = flipped ? FILES[7 - i] : FILES[i];
    const rank = flipped ? i + 1 : 8 - i;
    svg.append(s("text", { x: i * 10 + 9.2, y: 79.2, "text-anchor": "end", class: `coord ${(i + 7) % 2 === 0 ? "coord-on-light" : "coord-on-dark"}` }, file));
    svg.append(s("text", { x: 0.6, y: i * 10 + 3, class: `coord ${i % 2 === 0 ? "coord-on-light" : "coord-on-dark"}` }, String(rank)));
  }

  // Surlignage du dernier coup
  if (o.lastMove) {
    for (const sq of [o.lastMove.from, o.lastMove.to]) {
      const { x, y } = squareXY(sq, flipped);
      svg.append(s("rect", { x, y, width: 10, height: 10, class: "sq-hl" }));
    }
  }

  // Sélection, indice
  for (const [sq, cls] of [[o.selected, "sq-sel"], [o.hintSquare, "sq-hint"]]) {
    if (!sq) continue;
    const { x, y } = squareXY(sq, flipped);
    svg.append(s("rect", { x, y, width: 10, height: 10, class: cls }));
  }

  // Pièces
  let moving = null;
  for (const p of piecesFromFen(o.fen)) {
    const { x, y } = squareXY(p.square, flipped);
    const img = s("image", { href: PIECE_URL(p.color, p.type), x, y, width: 10, height: 10, class: "piece" });
    if (o.animate && o.lastMove && p.square === o.lastMove.to) moving = { img, from: squareXY(o.lastMove.from, flipped), x, y };
    svg.append(img);
  }

  // Coups jouables
  for (const sq of o.dots || []) {
    const { x, y } = squareXY(sq, flipped);
    svg.append(s("circle", { cx: x + 5, cy: y + 5, r: 1.6, class: "move-dot" }));
  }

  // Flèche du meilleur coup
  if (o.arrow) svg.append(arrow(squareXY(o.arrow.from, flipped), squareXY(o.arrow.to, flipped)));

  // Pastille de catégorie sur la case d'arrivée
  if (o.badge && CATEGORIES[o.badge.category]) {
    const { x, y } = squareXY(o.badge.square, flipped);
    const cx = Math.min(x + 9.2, 77.6);
    const cy = Math.max(y + 0.8, 2.4);
    svg.append(
      s("circle", { cx, cy, r: 2.4, class: "badge-ring", style: { stroke: catColorVar(o.badge.category) } }),
      s("g", { class: "board-badge" },
        s("circle", { cx, cy, r: 2.4, style: { fill: catColorVar(o.badge.category), stroke: "#0006", "stroke-width": 0.3 } }),
        s("text", { x: cx, y: cy + 0.95, "text-anchor": "middle", style: { font: "700 2.6px sans-serif", fill: "#0b0d10" } }, CATEGORIES[o.badge.category].symbol),
      ),
    );
  }

  host.replaceChildren(svg);

  // Animation « FLIP » : la pièce part de sa case d'origine et glisse.
  if (moving) {
    const dx = moving.from.x - moving.x;
    const dy = moving.from.y - moving.y;
    moving.img.style.transition = "none";
    moving.img.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        moving.img.style.transition = "";
        moving.img.style.transform = "translate(0, 0)";
      });
    });
  }
}

function arrow(a, b) {
  const ax = a.x + 5, ay = a.y + 5, bx = b.x + 5, by = b.y + 5;
  const ang = Math.atan2(by - ay, bx - ax);
  const head = 3.2;
  const ex = bx - Math.cos(ang) * head * 0.9;
  const ey = by - Math.sin(ang) * head * 0.9;
  const p1 = [bx - Math.cos(ang - 0.5) * head, by - Math.sin(ang - 0.5) * head];
  const p2 = [bx - Math.cos(ang + 0.5) * head, by - Math.sin(ang + 0.5) * head];
  return s("g", { class: "best-arrow" },
    s("line", { x1: ax, y1: ay, x2: ex, y2: ey, class: "arrow-shaft", "stroke-width": 1.6, "stroke-linecap": "round" }),
    s("polygon", { points: `${bx},${by} ${p1.join(",")} ${p2.join(",")}`, class: "arrow" }),
  );
}

/** Case cliquée sur l'échiquier (ou null). */
export function squareFromEvent(host, e, flipped) {
  const r = host.getBoundingClientRect();
  const f = Math.floor(((e.clientX - r.left) / r.width) * 8);
  const rk = Math.floor(((e.clientY - r.top) / r.height) * 8);
  if (f < 0 || f > 7 || rk < 0 || rk > 7) return null;
  return flipped ? FILES[7 - f] + (rk + 1) : FILES[f] + (8 - rk);
}
