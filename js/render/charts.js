/**
 * Graphique d'évaluation (SVG maison, zéro dépendance).
 * Aire blanche = chances de gain des Blancs ; points colorés = erreurs.
 * Cliquer n'importe où saute au coup correspondant.
 */
import { s } from "../utils/dom.js";
import { catColorVar } from "./board.js";
import { t } from "../i18n/index.js";

const MARKED = new Set(["brilliant", "great", "inaccuracy", "mistake", "blunder"]);

/**
 * @param {HTMLElement} host
 * @param {Object} o
 * @param {number[]} o.wins        win% des Blancs pour chaque position (n+1)
 * @param {string[]} o.categories  catégorie de chaque demi-coup (n)
 * @param {number} o.ply           position affichée (0…n)
 * @param {(ply:number)=>void} o.onSelect
 */
export function renderEvalGraph(host, o) {
  const W = Math.max(200, Math.round(host.clientWidth - 16));
  const H = 110;
  const n = o.wins.length - 1;
  const x = (i) => (n ? (i / n) * W : 0);
  const y = (w) => H - (w / 100) * H;

  const pts = o.wins.map((w, i) => `${x(i).toFixed(1)},${y(w).toFixed(1)}`);
  const area = `M0,${H} L${pts.join(" L")} L${W},${H} Z`;

  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": t("Évolution de l'évaluation au fil de la partie") },
    s("rect", { x: 0, y: 0, width: W, height: H, class: "bg", rx: 4 }),
    s("path", { d: area, class: "area-white" }),
    s("line", { x1: 0, x2: W, y1: H / 2, y2: H / 2, class: "mid" }),
    s("line", { x1: x(o.ply), x2: x(o.ply), y1: 0, y2: H, class: "cursor" }),
  );

  o.categories.forEach((cat, i) => {
    if (!MARKED.has(cat)) return;
    svg.append(s("circle", { cx: x(i + 1), cy: y(o.wins[i + 1]), r: 3.6, class: "dot", style: { fill: catColorVar(cat) } }));
  });

  svg.addEventListener("click", (e) => {
    const rect = svg.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    o.onSelect(Math.max(0, Math.min(n, Math.round(ratio * n))));
  });
  host.replaceChildren(svg);
}

/**
 * Anneau (donut) de répartition.
 * @param {{key:string, value:number, color:string, label:string}[]} parts
 */
export function donut(parts, { size = 150, thickness = 22, center = "" } = {}) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  const r = (size - thickness) / 2;
  const C = 2 * Math.PI * r;
  let offset = 0;
  const svg = s("svg", { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: "donut", role: "img", "aria-label": parts.map((p) => t("{label} : {value}", { label: p.label, value: p.value })).join(", ") },
    s("circle", { cx: size / 2, cy: size / 2, r, fill: "none", stroke: "var(--surface-2)", "stroke-width": thickness }),
  );
  for (const p of parts) {
    if (!p.value) continue;
    const len = (p.value / total) * C;
    svg.append(s("circle", {
      cx: size / 2, cy: size / 2, r, fill: "none", "stroke-width": thickness,
      "stroke-dasharray": `${Math.max(0, len - 1.5)} ${C}`, "stroke-dashoffset": -offset,
      transform: `rotate(-90 ${size / 2} ${size / 2})`, style: { stroke: p.color }, class: "donut-seg",
    }, s("title", {}, t("{label} : {value}", { label: p.label, value: p.value }))));
    offset += len;
  }
  if (center) svg.append(s("text", { x: size / 2, y: size / 2 + 7, "text-anchor": "middle", class: "donut-center" }, center));
  return svg;
}

/**
 * Barres verticales (temps par coup, etc.).
 * @param {{value:number, color:string, title:string, onClick?:()=>void}[]} bars
 */
export function barChart(bars, { height = 120, width = 600, max } = {}) {
  const m = max ?? Math.max(1, ...bars.map((b) => b.value));
  const bw = width / Math.max(1, bars.length);
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, class: "bars", preserveAspectRatio: "none", role: "img" });
  bars.forEach((b, i) => {
    const h = Math.max(1.5, (b.value / m) * (height - 4));
    const rect = s("rect", { x: i * bw + bw * 0.12, y: height - h, width: bw * 0.76, height: h, rx: Math.min(3, bw / 4), style: { fill: b.color } }, s("title", {}, b.title));
    if (b.onClick) {
      rect.style.cursor = "pointer";
      rect.addEventListener("click", b.onClick);
    }
    svg.append(rect);
  });
  return svg;
}

/**
 * Courbe simple (évolution du classement).
 * @param {{x:number, y:number, title?:string}[]} pts
 */
export function lineChart(pts, { width = 640, height = 160, pad = 28 } = {}) {
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, class: "line-chart", role: "img" });
  if (pts.length < 2) return svg;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const y0 = Math.min(...ys) - 10, y1 = Math.max(...ys) + 10;
  const X = (x) => pad + ((x - x0) / (x1 - x0 || 1)) * (width - pad * 1.5);
  const Y = (y) => height - pad / 1.5 - ((y - y0) / (y1 - y0 || 1)) * (height - pad * 1.4);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const area = `${d} L${X(x1).toFixed(1)},${height - pad / 1.5} L${X(x0).toFixed(1)},${height - pad / 1.5} Z`;
  svg.append(
    s("defs", {}, s("linearGradient", { id: "lc-grad", x1: 0, y1: 0, x2: 0, y2: 1 },
      s("stop", { offset: "0%", style: { "stop-color": "var(--accent)", "stop-opacity": 0.35 } }),
      s("stop", { offset: "100%", style: { "stop-color": "var(--accent)", "stop-opacity": 0 } }))),
    s("path", { d: area, fill: "url(#lc-grad)" }),
    s("path", { d, class: "lc-line" }),
    s("text", { x: 4, y: Y(y1 - 10) + 4, class: "lc-label" }, String(Math.round(y1 - 10))),
    s("text", { x: 4, y: Y(y0 + 10) + 4, class: "lc-label" }, String(Math.round(y0 + 10))),
  );
  const last = pts.at(-1);
  svg.append(s("circle", { cx: X(last.x), cy: Y(last.y), r: 4, class: "lc-dot" }, s("title", {}, last.title ?? String(last.y))));
  return svg;
}
