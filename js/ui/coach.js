/**
 * Écran Coach : points faibles, preuves cliquables, conseils, points forts.
 * Source : la partie courante, ou le profil multi-parties s'il existe.
 */
import { $, h, mount, prefersReducedMotion } from "../utils/dom.js";
import { store } from "../state/store.js";
import { computeGameStats } from "../stats/gameStats.js";
import { estimateElo } from "../stats/eloEstimate.js";
import { coach } from "../stats/coach.js";
import { moveLabel } from "../core/game.js";
import { povSwitch, emptyState, kpi } from "./stats.js";

let source = "game"; // "game" | "profile"

/** Ouvre une preuve : charge la bonne partie puis saute au coup. */
let openEvidence = () => {};
export function initCoach({ onOpenEvidence }) {
  openEvidence = onOpenEvidence;
  store.on((state, changed) => {
    if (state.route === "coach" && changed.some((k) => ["route", "analysis", "pov", "game", "profile"].includes(k))) render(state);
  });
}

/** Construit les items { stats, game, analysis, gameIndex } selon la source. */
export function coachItems(state, src) {
  if (src === "profile" && state.profile?.analyzed?.length) {
    return state.profile.analyzed.map(({ game, analysis, color }, gameIndex) => ({ game, analysis, gameIndex, stats: computeGameStats(game, analysis, color) }));
  }
  if (!state.game || !state.analysis) return [];
  return [{ game: state.game, analysis: state.analysis, gameIndex: -1, stats: computeGameStats(state.game, state.analysis, state.pov) }];
}

function render(state) {
  const root = $("#coach-root");
  const hasProfile = Boolean(state.profile?.analyzed?.length);
  if (!hasProfile) source = "game";
  const items = coachItems(state, source);
  if (!items.length) return mount(root, emptyState("Le Coach attend une partie", "Analysez une partie (ou chargez votre profil Chess.com / Lichess) pour obtenir un diagnostic personnalisé."));

  const { weaknesses, strengths } = coach(items);
  const elo = estimateElo(items.map((it) => it.stats));
  const n = items.length;

  const sourceSwitch = hasProfile
    ? h("div", { class: "segmented", role: "radiogroup", "aria-label": "Source" },
        ...[["game", "Cette partie"], ["profile", `Mon profil (${state.profile.analyzed.length} parties)`]].map(([v, label]) =>
          h("label", {}, h("input", { type: "radio", name: "coach-src", value: v, checked: source === v, onChange: () => { source = v; render(store.get()); } }), h("span", {}, label)),
        ),
      )
    : null;

  mount(root,
    h("header", { class: "screen-head" },
      h("div", {},
        h("h1", { class: "display" }, n > 1 ? `Diagnostic sur ${n} parties` : `Diagnostic : ${items[0].stats.name}`),
      ),
      h("div", { class: "row" }, sourceSwitch, source === "game" ? povSwitch(state) : null),
    ),
    h("div", { class: "kpis" },
      kpi("Elo estimé", elo ? `${elo.value}` : "–", elo ? `${elo.low} – ${elo.high}` : ""),
      kpi("Fiabilité", elo ? elo.confidence : "–", elo ? `${elo.games} partie${elo.games > 1 ? "s" : ""} · ${elo.basis.join(", ")}` : ""),
      kpi("Points à travailler", String(weaknesses.length)),
      kpi("Points forts", String(strengths.length)),
    ),
    weaknesses.length
      ? h("div", { class: "coach-grid" }, weaknesses.map((w, k) => insightCard(w, k, items)))
      : h("div", { class: "card" }, h("h3", { class: "card-title" }, "Rien de net à signaler"), h("p", {}, "Aucune faiblesse ne ressort clairement de ces données. Plus vous analysez de parties, plus le diagnostic est fiable.")),
    strengths.length
      ? h("section", { class: "strengths" },
          h("h2", { class: "display" }, "Vos points forts"),
          h("div", { class: "coach-grid" }, strengths.map((s) => h("div", { class: "card strength" }, h("h3", {}, s.title), h("p", { class: "hint" }, s.detail)))),
        )
      : null,
  );
}

const SEV = { 3: "Priorité haute", 2: "À travailler", 1: "À surveiller" };

function insightCard(w, k, items) {
  const card = h("article", { class: "card insight tilt", dataset: { sev: w.severity }, style: { "--i": k } },
    h("div", { class: "insight-top" },
      h("span", { class: "sev" }, SEV[w.severity]),
      h("span", { class: "metric" }, w.metric),
    ),
    h("h3", { class: "insight-title" }, w.title),
    h("p", { class: "insight-detail" }, w.detail),
    h("ul", { class: "advice" }, w.advice.map((a) => h("li", {}, a))),
    w.evidence.length
      ? h("div", { class: "evidence" },
          h("span", { class: "hint" }, "Exemples : "),
          w.evidence.slice(0, 8).map((e) => {
            const it = items.find((x) => x.gameIndex === e.gameIndex);
            const p = it.game.plies[e.ply];
            return h("button", { class: "chip", type: "button", onClick: () => openEvidence(e, it) },
              (items.length > 1 ? `P${e.gameIndex + 1} · ` : "") + moveLabel(p));
          }),
        )
      : null,
  );
  attachTilt(card);
  return card;
}

/** Inclinaison 3D au survol (CSS transform, coût quasi nul). */
function attachTilt(el) {
  if (prefersReducedMotion()) return;
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--rx", `${(-y * 6).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${(x * 8).toFixed(2)}deg`);
    el.style.setProperty("--gx", `${(x + 0.5) * 100}%`);
    el.style.setProperty("--gy", `${(y + 0.5) * 100}%`);
  });
  el.addEventListener("pointerleave", () => {
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
  });
}
