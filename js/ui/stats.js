/**
 * Écran Statistiques d'une partie.
 */
import { $, h, mount } from "../utils/dom.js";
import { store } from "../state/store.js";
import { computeGameStats, PHASE_FR } from "../stats/gameStats.js";
import { estimateElo } from "../stats/eloEstimate.js";
import { CATEGORIES, CATEGORY_ORDER } from "../core/classify.js";
import { MOTIFS } from "../core/tactics.js";
import { moveLabel, PIECE_NAME } from "../core/game.js";
import { donut, barChart } from "../render/charts.js";
import { catColorVar } from "../render/board.js";
import { exportAnnotatedPgn, downloadText } from "../core/pgnExport.js";
import { t } from "../i18n/index.js";

const RESULT_FR = { win: t("Victoire"), loss: t("Défaite"), draw: t("Nulle") };
/** Phrases entières : [vous, l'adversaire]. */
const STANDOUT_FR = {
  brilliant: [t("vous trouvez un coup brillant"), t("l'adversaire trouve un coup brillant")],
  great: [t("vous trouvez le seul bon coup"), t("l'adversaire trouve le seul bon coup")],
};
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function initStats() {
  store.on((state, changed) => {
    if (state.route === "stats" && changed.some((k) => ["route", "analysis", "pov", "game"].includes(k))) render(state);
  });
}

/** Aller à un coup dans l'écran d'analyse. */
export function goToPly(i) {
  store.set({ ply: i + 1 });
  location.hash = "#/analyse";
}

/** Sélecteur « point de vue » partagé par Stats et Coach. */
export function povSwitch(state) {
  const g = state.game;
  const opt = (c, label) =>
    h("label", {},
      h("input", { type: "radio", name: "pov-" + Math.random().toString(36).slice(2, 6), value: c, checked: state.pov === c, onChange: () => store.set({ pov: c }) }),
      h("span", {}, label),
    );
  return h("div", { class: "segmented", role: "radiogroup", "aria-label": t("Point de vue") },
    opt("w", g.headers.White || t("Blancs")),
    opt("b", g.headers.Black || t("Noirs")),
  );
}

export function kpi(label, value, sub) {
  return h("div", { class: "kpi card" }, h("span", { class: "kpi-label" }, label), h("span", { class: "kpi-value num" }, value), sub ? h("span", { class: "kpi-sub" }, sub) : null);
}

function render(state) {
  const root = $("#stats-root");
  const { game, analysis, pov } = state;
  if (!game || !analysis) {
    return mount(root, emptyState(t("Pas encore de statistiques"), t("Analysez une partie pour voir ses statistiques détaillées.")));
  }
  const st = computeGameStats(game, analysis, pov);
  const elo = estimateElo([st]);

  // Répartition des catégories
  const parts = CATEGORY_ORDER.map((c) => ({ key: c, value: st.counts[c] || 0, color: catColorVar(c), label: CATEGORIES[c].label })).filter((p) => p.value);

  // Précision par phase
  const phaseRows = Object.entries(st.byPhase).map(([ph, d]) =>
    h("div", { class: "phase-row" },
      h("span", {}, PHASE_FR[ph]),
      h("div", { class: "phase-track" }, h("div", { class: "phase-fill", style: { width: `${d.accuracy ?? 0}%`, "--c": d.accuracy == null ? "var(--surface-2)" : d.accuracy >= 85 ? "var(--mv-best)" : d.accuracy >= 70 ? "var(--mv-inaccuracy)" : "var(--mv-blunder)" } })),
      h("span", { class: "num" }, d.accuracy == null ? (d.moves ? t("trop court") : "–") : `${d.accuracy.toFixed(0)} %`),
    ),
  );

  // Temps par coup
  const timeCard = st.time
    ? h("div", { class: "card span-2" },
        h("h3", { class: "card-title" }, t("Temps de réflexion par coup")),
        h("div", { class: "chart-wrap" }, barChart(st.time.series.map((x) => ({
          value: x.t, color: catColorVar(x.cat),
          title: t("{move} — {sec} s ({cat})", { move: moveLabel(game.plies[x.i]), sec: x.t.toFixed(1), cat: CATEGORIES[x.cat].label }),
          onClick: () => goToPly(x.i),
        })))),
        h("p", { class: "hint" }, [
          t("Moyenne : {s} s par coup", { s: st.time.avg.toFixed(1) }),
          st.time.avgOnErrors != null ? t("sur vos erreurs : {s} s", { s: st.time.avgOnErrors.toFixed(1) }) : null,
          st.time.zeitnotErrors.length ? t("{n} erreur(s) en manque de temps", { n: st.time.zeitnotErrors.length }) : null,
        ].filter(Boolean).join(" · ")),
      )
    : h("div", { class: "card span-2" }, h("h3", { class: "card-title" }, t("Temps de réflexion")), h("p", { class: "hint" }, t("Ce PGN ne contient pas d'horloges ([%clk]). Les parties importées de Chess.com ou Lichess en ont.")));

  const motifs = Object.entries(st.motifs).sort((a, b) => b[1] - a[1]);
  const pieces = Object.entries(st.errorPieces).sort((a, b) => b[1] - a[1]);

  mount(root,
    h("header", { class: "screen-head" },
      h("div", {},
        h("h1", { class: "display" }, st.name, st.result ? h("span", { class: "result-chip", dataset: { r: st.result } }, RESULT_FR[st.result]) : null),
        analysis.opening ? h("p", { class: "hint" }, `${analysis.opening.eco} · ${analysis.opening.name}`) : null,
      ),
      h("div", { class: "row" },
        povSwitch(state),
        h("button", { class: "btn btn-ghost", type: "button", onClick: () => downloadText(`analyse-${game.id}.pgn`, exportAnnotatedPgn(game, analysis)) }, t("⤓ PGN annoté")),
      ),
    ),
    h("div", { class: "kpis" },
      kpi(t("Précision"), st.accuracy != null ? `${st.accuracy.toFixed(1)} %` : "–"),
      kpi(t("Perte moyenne"), `${st.acpl}`, t("centipions par coup")),
      kpi(t("Elo estimé"), elo ? `${elo.value}` : "–", elo ? t("entre {low} et {high} · fiabilité {confidence}", { low: elo.low, high: elo.high, confidence: elo.confidence }) : ""),
      kpi(t("Meilleure série"), `${st.bestStreak}`, t("bons coups d'affilée")),
      kpi(t("Sortie de théorie"), st.bookExitMove ? t("coup {n}", { n: st.bookExitMove }) : "–"),
    ),
    h("div", { class: "stats-grid" },
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, t("Répartition des coups")),
        h("div", { class: "donut-wrap" },
          donut(parts, { center: `${st.moves}` }),
          h("ul", { class: "legend" }, parts.map((p) => h("li", {}, h("span", { class: "badge", dataset: { cat: p.key } }, CATEGORIES[p.key].symbol), `${p.label}`, h("b", { class: "num" }, String(p.value))))),
        ),
      ),
      h("div", { class: "card" }, h("h3", { class: "card-title" }, t("Précision par phase")), h("div", { class: "phases" }, phaseRows)),
      timeCard,
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, t("Moments clés")),
        st.swings.length
          ? h("ol", { class: "moments" }, st.swings.map((sw) => {
              const p = game.plies[sw.i];
              const pa = analysis.plies[sw.i];
              const mine = p.color === pov;
              return h("li", {},
                h("button", { type: "button", class: "moment", onClick: () => goToPly(sw.i) },
                  h("span", { class: "badge", dataset: { cat: pa.category } }, CATEGORIES[pa.category].symbol),
                  h("span", {}, h("b", {}, moveLabel(p)), " — ", sw.positive
                    ? STANDOUT_FR[pa.category][mine ? 0 : 1]
                    : mine
                      ? t("vous perdez {pct} % de chances de gain", { pct: Math.abs(Math.round(sw.delta)) })
                      : t("l'adversaire perd {pct} % de chances de gain", { pct: Math.abs(Math.round(sw.delta)) })),
                ),
              );
            }))
          : h("p", { class: "hint" }, t("Partie sans gros retournement.")),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, t("Motifs de vos erreurs")),
        motifs.length ? h("ul", { class: "plain-list" }, motifs.map(([m, n]) => h("li", {}, MOTIFS[m], h("b", { class: "num" }, String(n))))) : h("p", { class: "hint" }, t("Aucun motif tactique récurrent détecté.")),
        pieces.length ? h("p", { class: "hint" }, t("Pièces jouées lors de vos erreurs : {list}", { list: pieces.map(([p, n]) => `${capitalize(PIECE_NAME[p])} ×${n}`).join(", ") })) : null,
        st.notConverted ? h("p", { class: "hint warn" }, t("Vous avez atteint {pct} % de chances de gain sans gagner la partie.", { pct: Math.round(st.notConverted.peak) })) : null,
      ),
    ),
    h("p", { class: "hint" }, t("L'Elo estimé est indicatif : sur une seule partie, la marge d'erreur est de plusieurs centaines de points. Il se précise avec le profil multi-parties.")),
  );
}

export function emptyState(title, text) {
  return h("div", { class: "empty-state" }, h("h2", { class: "display" }, title), h("p", {}, text), h("a", { class: "btn btn-primary", href: "#/accueil" }, t("Importer une partie")));
}
