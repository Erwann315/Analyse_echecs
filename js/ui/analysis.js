/**
 * Vue Analyse : échiquier, barre d'éval, graphique, liste des coups,
 * résumé et explication du coup courant.
 *
 * Cette vue est « réactive » : elle ne fait que dessiner l'état du store.
 * Naviguer = store.set({ ply }) ; tout le reste se redessine seul.
 */
import { $, h, mount } from "../utils/dom.js";
import { store } from "../state/store.js";
import { renderBoard, catColorVar } from "../render/board.js";
import { renderEvalGraph } from "../render/charts.js";
import { CATEGORIES, CATEGORY_ORDER, TAGS } from "../core/classify.js";
import { formatEval } from "../core/evaluation.js";
import { sanLocal, moveLabel, formatClock } from "../core/game.js";
import { t } from "../i18n/index.js";

const EXPLAIN = {
  brilliant: t("Sacrifice brillant : du matériel donné contre un avantage durable."),
  great: t("Le seul bon coup de la position : tout autre choix coûtait très cher."),
  best: t("Le meilleur coup selon Stockfish."),
  excellent: t("Presque aussi fort que le meilleur coup."),
  good: t("Un coup correct, mais il existait mieux."),
  book: t("Un coup connu de la théorie des ouvertures."),
  forced: t("C'était le seul coup légal."),
  inaccuracy: t("Coup imprécis : une partie de l'avantage s'envole."),
  mistake: t("Erreur : la position se dégrade nettement."),
  blunder: t("Gaffe : ce coup change le cours de la partie."),
};

let playTimer = null;
let lastRendered = { ply: -1, gameId: null };

export function initAnalysis() {
  // Boutons de navigation
  document.querySelector(".board-controls").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-nav]");
    if (btn) navigate(btn.dataset.nav);
  });

  // Clavier (sauf quand on tape dans un champ)
  document.addEventListener("keydown", (e) => {
    if (store.get().route !== "analyse" || !store.get().game) return;
    if (e.target.closest("input, textarea, select, [contenteditable]")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // ne pas voler Ctrl+F, Alt+← (navigateur)
    const map = { ArrowLeft: "prev", ArrowRight: "next", ArrowUp: "start", ArrowDown: "end", " ": "play", f: "flip", F: "flip" };
    if (map[e.key]) {
      e.preventDefault();
      navigate(map[e.key]);
    }
  });

  // Le graphique dépend de la largeur : on le redessine au redimensionnement.
  new ResizeObserver(() => drawGraph(store.get())).observe($("#evalgraph"));

  store.on((state, changed) => {
    // La lecture automatique s'arrête quand on change de partie ou d'écran.
    if (playTimer && changed.some((k) => ["game", "route"].includes(k))) stopPlay();
    if (changed.some((k) => ["game", "analysis", "ply", "flipped", "settings"].includes(k))) render(state, changed);
  });
}

export function navigate(action) {
  const { game, ply, flipped } = store.get();
  if (!game) return;
  const n = game.plies.length;
  if (action !== "play") stopPlay();
  switch (action) {
    case "start": return store.set({ ply: 0 });
    case "end": return store.set({ ply: n });
    case "prev": return store.set({ ply: Math.max(0, ply - 1) });
    case "next": return store.set({ ply: Math.min(n, ply + 1) });
    case "flip": return store.set({ flipped: !flipped });
    case "play": return playTimer ? stopPlay() : startPlay();
  }
}

function startPlay() {
  const btn = document.querySelector('[data-nav="play"]');
  btn.textContent = "⏸";
  btn.setAttribute("aria-label", t("Pause"));
  if (store.get().ply >= store.get().game.plies.length) store.set({ ply: 0 });
  playTimer = setInterval(() => {
    const { ply, game } = store.get();
    if (ply >= game.plies.length) return stopPlay();
    store.set({ ply: ply + 1 });
  }, 900);
}

function stopPlay() {
  clearInterval(playTimer);
  playTimer = null;
  const btn = document.querySelector('[data-nav="play"]');
  btn.textContent = "▶";
  btn.setAttribute("aria-label", t("Lecture"));
}

/* ───────────────────────── Rendu ───────────────────────── */

function render(state, changed) {
  const { game } = state;
  $("#analysis-empty").hidden = Boolean(game);
  $("#analysis-layout").hidden = !game;
  if (!game) return;

  const structural = changed.includes("game") || changed.includes("analysis") || changed.includes("flipped");
  drawBoard(state, !structural && state.ply === lastRendered.ply + 1 && lastRendered.gameId === game.id);
  if (changed.includes("ply") || changed.includes("analysis")) showReaction(state);
  drawEvalBar(state);
  drawPlayers(state);
  drawInsight(state);
  if (structural) {
    drawMoveList(state);
    drawSummary(state);
  }
  highlightMove(state);
  drawGraph(state);
  lastRendered = { ply: state.ply, gameId: game.id };
}

/** Coups qui méritent une réaction visible sur le plateau. */
const REACTIONS = new Set(["brilliant", "great", "inaccuracy", "mistake", "blunder"]);

/**
 * Réaction du plateau à chaque coup marquant : un bandeau coloré, un halo sur le bord
 * du plateau et (dessinés par board.js) une pastille qui « pop » avec un anneau.
 * On recrée l'élément à chaque fois : cela relance l'animation CSS.
 */
function showReaction({ game, analysis, ply }) {
  const wrap = $("#board-wrap");
  const host = $("#board-reaction");
  wrap.removeAttribute("data-react");
  mount(host);
  if (!ply) return;
  const cat = analysis?.plies[ply - 1]?.category;
  const mate = ply === game.plies.length && game.plies[ply - 1].san.endsWith("#");
  if (!mate && !REACTIONS.has(cat)) return;
  const color = mate ? "var(--accent)" : catColorVar(cat);
  void wrap.offsetWidth; // force le recalcul du style : l'animation repart de zéro
  wrap.dataset.react = mate ? "mate" : cat;
  wrap.style.setProperty("--react", color);
  mount(host, h("div", { class: "reaction", style: { "--c": color } }, mate ? t("Échec et mat !") : `${CATEGORIES[cat].symbol}  ${CATEGORIES[cat].label}`));
}

function drawBoard(state, animate) {
  const { game, analysis, ply, flipped } = state;
  const fen = ply === 0 ? game.startFen : game.plies[ply - 1].fenAfter;
  const last = ply > 0 ? game.plies[ply - 1] : null;
  const pa = ply > 0 ? analysis?.plies[ply - 1] : null;
  // La flèche montre ce qu'il fallait jouer, quand le coup joué n'était pas le meilleur.
  const showArrow = pa && pa.bestUci && pa.bestUci !== last.uci && !["book", "forced", "best", "brilliant", "great"].includes(pa.category);
  renderBoard($("#board"), {
    fen,
    flipped,
    lastMove: last ? { from: last.from, to: last.to } : null,
    arrow: showArrow ? { from: pa.bestUci.slice(0, 2), to: pa.bestUci.slice(2, 4) } : null,
    badge: pa ? { square: last.to, category: pa.category } : null,
    animate,
  });
}

function drawEvalBar(state) {
  const { analysis, ply, flipped } = state;
  const bar = $("#evalbar");
  const ev = analysis?.positions[ply]?.eval;
  const win = ev ? analysis.positions[ply].win : 50;
  bar.classList.toggle("is-flipped", flipped);
  $(".evalbar-fill", bar).style.height = `${win}%`;
  bar.dataset.side = win >= 50 ? "w" : "b";
  $(".evalbar-label", bar).textContent = ev ? formatEval(ev).replace("+", "") : "";
  bar.setAttribute("aria-valuenow", String(Math.round(win)));
  bar.setAttribute("aria-valuetext", ev ? t("Évaluation {value}", { value: formatEval(ev) }) : t("Non analysé"));
}

function drawPlayers(state) {
  const { game, ply, flipped } = state;
  const H = game.headers;
  const clockAt = (color) => {
    for (let i = ply - 1; i >= 0; i--) if (game.plies[i].color === color && game.plies[i].clock != null) return game.plies[i].clock;
    return null;
  };
  const strip = (color) => {
    const name = color === "w" ? H.White : H.Black;
    const elo = color === "w" ? H.WhiteElo : H.BlackElo;
    const clk = clockAt(color);
    return [
      h("span", { class: "chip", style: { background: color === "w" ? "#f2efe6" : "#22252b" } }),
      h("span", { class: "name" }, name || (color === "w" ? t("Blancs") : t("Noirs"))),
      elo && elo !== "?" ? h("span", { class: "elo" }, `(${elo})`) : null,
      clk != null ? h("span", { class: "clock" }, formatClock(clk, { tenths: true })) : null,
    ];
  };
  mount($("#player-top"), strip(flipped ? "w" : "b"));
  mount($("#player-bottom"), strip(flipped ? "b" : "w"));
}

function drawMoveList(state) {
  const { game, analysis } = state;
  const items = [];
  game.plies.forEach((p, i) => {
    if (p.color === "w" || i === 0) items.push(h("li", { class: "no" }, `${p.moveNumber}.`));
    if (i === 0 && p.color === "b") items.push(h("li", {}, "…"));
    const pa = analysis?.plies[i];
    items.push(
      h("li", {},
        h("button", { class: "mv", type: "button", dataset: { ply: i + 1 }, onClick: () => store.set({ ply: i + 1 }) },
          pa ? h("span", { class: "badge", dataset: { cat: pa.category }, title: CATEGORIES[pa.category].label }, CATEGORIES[pa.category].symbol) : null,
          sanLocal(p.san),
        ),
      ),
    );
  });
  mount($("#movelist"), items);
}

function highlightMove(state) {
  const list = $("#movelist");
  list.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
  const cur = list.querySelector(`[data-ply="${state.ply}"]`);
  if (cur) {
    cur.setAttribute("aria-current", "true");
    // On fait défiler SEULEMENT la liste. scrollIntoView() faisait aussi défiler la page entière :
    // le plateau sortait de l'écran à chaque coup, et on ne voyait plus sa réaction.
    const r = cur.getBoundingClientRect();
    const b = list.getBoundingClientRect();
    if (r.top < b.top) list.scrollTop -= b.top - r.top;
    else if (r.bottom > b.bottom) list.scrollTop += r.bottom - b.bottom;
  }
}

function drawSummary(state) {
  const { game, analysis } = state;
  const host = $("#summary");
  if (!analysis) return mount(host, h("p", { class: "hint" }, t("L'analyse démarre…")));

  const ring = (v) => h("div", { class: "acc-ring", style: { "--p": v ?? 0 } }, h("span", {}, v == null ? "–" : v.toFixed(1)));
  const op = analysis.opening;
  const rows = CATEGORY_ORDER.filter((c) => analysis.counts.w[c] || analysis.counts.b[c]).flatMap((c) => [
    h("span", { class: "n" }, String(analysis.counts.w[c] || 0)),
    h("span", { class: "lbl" }, h("span", { class: "badge", dataset: { cat: c } }, CATEGORIES[c].symbol), CATEGORIES[c].label),
    h("span", { class: "n" }, String(analysis.counts.b[c] || 0)),
  ]);

  mount(host,
    h("h3", { class: "card-title" }, t("Précision")),
    h("div", { class: "summary-head" },
      h("div", {}, ring(analysis.accuracy.w), h("div", { class: "summary-name" }, game.headers.White || t("Blancs"))),
      h("span", { class: "summary-vs" }, "vs"),
      h("div", {}, ring(analysis.accuracy.b), h("div", { class: "summary-name" }, game.headers.Black || t("Noirs"))),
    ),
    op ? h("p", { class: "summary-opening" }, `${op.eco} · ${op.name}`) : null,
    h("div", { class: "cat-table" }, rows),
    h("p", { class: "hint" }, t("Perte moyenne : {w} / {b} centipions · profondeur {depth} · {sec} s", { w: analysis.acpl.w, b: analysis.acpl.b, depth: analysis.depth, sec: (analysis.durationMs / 1000).toFixed(0) })),
    h("a", { class: "btn btn-primary", href: "#/defi" }, t("Rejouer les moments clés")),
  );
}

function drawInsight(state) {
  const { game, analysis, ply } = state;
  const host = $("#move-insight");
  if (ply === 0) return mount(host, h("p", { class: "insight-text" }, t("Position de départ. Utilisez ← → pour parcourir la partie.")));

  const p = game.plies[ply - 1];
  const pa = analysis?.plies[ply - 1];
  const label = moveLabel(p);
  if (!pa) return mount(host, h("div", { class: "insight-head" }, label), h("p", { class: "insight-text" }, t("Analyse en attente…")));

  const cat = CATEGORIES[pa.category];
  const winVars = { before: Math.round(pa.winBefore), after: Math.round(pa.winAfter) };
  const winText = p.timeSpent != null
    ? t("Chances de gain : {before} % → {after} % · {time} s de réflexion", { ...winVars, time: p.timeSpent.toFixed(1) })
    : t("Chances de gain : {before} % → {after} %", winVars);
  const showBest = pa.bestSan && pa.bestUci !== p.uci && !["book", "forced"].includes(pa.category);
  mount(host,
    h("div", { class: "insight-head" },
      h("span", { class: "badge", dataset: { cat: pa.category } }, cat.symbol),
      h("span", {}, `${label} — ${cat.label}`),
      h("span", { class: "insight-eval" }, formatEval(pa.evalAfter)),
    ),
    h("p", { class: "insight-text" }, EXPLAIN[pa.category]),
    pa.tags.length ? h("p", { class: "insight-text" }, h("b", {}, pa.tags.map((tag) => TAGS[tag]).join(" · "))) : null,
    ...(pa.explanations || []).map((e) => h("p", { class: "insight-why" }, e.text)),
    h("p", { class: "insight-text" }, winText),
    showBest ? h("p", { class: "insight-text" }, t("Meilleur coup :") + " ", h("b", {}, sanLocal(pa.bestSan))) : null,
    showBest && pa.bestPvSan.length > 1 ? h("p", { class: "insight-pv" }, t("Suite : {line}", { line: pa.bestPvSan.map(sanLocal).join(" ") })) : null,
  );
}

function drawGraph(state) {
  const { analysis, ply, game } = state;
  const host = $("#evalgraph");
  if (!game || host.offsetParent === null) return;
  if (!analysis) return mount(host);
  renderEvalGraph(host, {
    wins: analysis.positions.map((p) => p.win),
    categories: analysis.plies.map((p) => p.category),
    ply,
    onSelect: (i) => store.set({ ply: i }),
  });
}

