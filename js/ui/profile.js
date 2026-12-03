/**
 * Écran Profil : bilan multi-parties d'un joueur Chess.com / Lichess,
 * + analyse en LOT des N dernières parties pour nourrir le Coach.
 */
import { $, h, mount, toast, formatDate } from "../utils/dom.js";
import { store } from "../state/store.js";
import { computeProfileStats, TIME_CLASS_FR } from "../stats/profileStats.js";
import { computeGameStats } from "../stats/gameStats.js";
import { estimateElo } from "../stats/eloEstimate.js";
import { parseGame } from "../core/game.js";
import { analyzeGame } from "../core/analyzer.js";
import { lineChart } from "../render/charts.js";
import { kpi } from "./stats.js";

let batch = null; // AbortController de l'analyse en lot
let batchUser = null; // pseudo analysé par le lot en cours
let onOpenGame = () => {};

export function initProfile({ openGame }) {
  onOpenGame = openGame;
  store.on((state, changed) => {
    // Quitter l'écran ou changer de profil interrompt le lot : sinon la progression et « Annuler » se perdraient.
    if (batch && ((changed.includes("route") && state.route !== "profil") || (changed.includes("profile") && state.profile?.user !== batchUser))) batch.abort();
    if (state.route === "profil" && changed.some((k) => ["route", "profile"].includes(k))) render(state);
  });
}

const pct = (x) => (x == null ? "–" : `${Math.round(x)} %`);

function wdl(t) {
  const w = t.n ? (t.win / t.n) * 100 : 0, d = t.n ? (t.draw / t.n) * 100 : 0;
  return h("div", { class: "wdl", title: `${t.win} victoires · ${t.draw} nulles · ${t.loss} défaites` },
    h("span", { class: "wdl-w", style: { width: `${w}%` } }),
    h("span", { class: "wdl-d", style: { width: `${d}%` } }),
    h("span", { class: "wdl-l", style: { width: `${100 - w - d}%` } }),
  );
}

function render(state) {
  const root = $("#profile-root");
  const p = state.profile;
  if (!p) {
    return mount(root, h("div", { class: "empty-state" },
      h("h2", { class: "display" }, "Aucun profil chargé"),
      h("p", {}, "Entrez votre pseudo Chess.com ou Lichess sur l'accueil : vos dernières parties publiques apparaîtront ici."),
      h("a", { class: "btn btn-primary", href: "#/accueil" }, "Charger mon profil"),
    ));
  }
  const st = computeProfileStats(p.games);
  const analyzed = p.analyzed || [];
  const perGame = analyzed.map((a) => computeGameStats(a.game, a.analysis, a.color));
  const elo = perGame.length ? estimateElo(perGame) : null;
  const accs = perGame.map((x) => x.accuracy).filter((x) => x != null);
  const avgAcc = accs.length ? accs.reduce((s, x) => s + x, 0) / accs.length : null;
  const dateFmt = (d) => formatDate(d, { day: "numeric", month: "short" });

  mount(root,
    h("header", { class: "screen-head" },
      h("div", {},
        h("p", { class: "eyebrow" }, p.platform === "chesscom" ? "Profil Chess.com" : "Profil Lichess"),
        h("h1", { class: "display" }, p.user),
        h("p", { class: "hint" }, `${st.total.n} parties, du ${dateFmt(st.first)} au ${dateFmt(st.last)}`),
      ),
    ),
    h("div", { class: "kpis" },
      kpi("Score", pct(st.total.score), `${st.total.win} V · ${st.total.draw} N · ${st.total.loss} D`),
      kpi("Avec les Blancs", pct(st.byColor.w.score), `${st.byColor.w.n} parties`),
      kpi("Avec les Noirs", pct(st.byColor.b.score), `${st.byColor.b.n} parties`),
      kpi("Série en cours", `${st.streak.n}`, { win: "victoire(s)", loss: "défaite(s)", draw: "nulle(s)" }[st.streak.type] ?? ""),
      kpi("Précision moyenne", avgAcc != null ? `${avgAcc.toFixed(1)} %` : "–", perGame.length ? `sur ${perGame.length} parties analysées` : "analyse en lot requise"),
      kpi("Elo estimé", elo ? `${elo.value}` : "–", elo ? `${elo.low} – ${elo.high} · fiabilité ${elo.confidence}` : ""),
    ),
    batchCard(p),
    h("div", { class: "stats-grid" },
      h("div", { class: "card span-2" },
        h("h3", { class: "card-title" }, `Évolution du classement${st.mainTimeClass ? " · " + (st.byTimeClass[0]?.label ?? "") : ""}`),
        st.ratings.length >= 2
          ? h("div", { class: "chart-wrap" }, lineChart(st.ratings.map((r) => ({ x: +r.date, y: r.rating, title: `${r.rating} — ${dateFmt(r.date)}` }))))
          : h("p", { class: "hint" }, "Pas assez de parties classées pour tracer une courbe."),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, "Par cadence"),
        h("ul", { class: "rows" }, st.byTimeClass.map((t) => h("li", {}, h("span", {}, t.label), wdl(t), h("b", { class: "num" }, pct(t.score)), h("span", { class: "hint" }, `${t.n}`)))),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, "Moment de la journée"),
        h("ul", { class: "rows" }, st.hours.map((t) => h("li", {}, h("span", {}, t.label), wdl(t), h("b", { class: "num" }, pct(t.score)), h("span", { class: "hint" }, `${t.n}`)))),
        st.tilt ? h("p", { class: "hint" + (st.tilt.score < st.total.score - 10 ? " warn" : "") }, `Juste après une défaite (moins de 30 min) : ${pct(st.tilt.score)} de score sur ${st.tilt.n} parties${st.tilt.score < st.total.score - 10 ? " — attention au « tilt », faites une pause après une défaite." : "."}`) : null,
      ),
      h("div", { class: "card span-2" },
        h("h3", { class: "card-title" }, "Vos ouvertures"),
        st.openings.length
          ? h("table", { class: "table" },
              h("thead", {}, h("tr", {}, h("th", {}, "Ouverture"), h("th", {}, "Parties"), h("th", {}, "Résultats"), h("th", {}, "Score"), h("th", {}, "Blancs"), h("th", {}, "Noirs"))),
              h("tbody", {}, st.openings.map((o) => h("tr", {},
                h("td", {}, o.name), h("td", { class: "num" }, String(o.n)), h("td", {}, wdl(o)),
                h("td", { class: "num" + (o.score < 40 ? " bad" : o.score >= 60 ? " good" : "") }, pct(o.score)),
                h("td", { class: "num" }, o.byColor.w.n ? pct(o.byColor.w.score) : "–"),
                h("td", { class: "num" }, o.byColor.b.n ? pct(o.byColor.b.score) : "–"),
              ))),
            )
          : h("p", { class: "hint" }, "Ouvertures non renseignées dans ces parties."),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, "Comment vous gagnez"),
        h("ul", { class: "plain-list" }, st.winsBy.map((t) => h("li", {}, t.label, h("b", { class: "num" }, String(t.n))))),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, "Comment vous perdez"),
        h("ul", { class: "plain-list" }, st.lossesBy.map((t) => h("li", {}, t.label, h("b", { class: "num" }, String(t.n))))),
      ),
      perGame.length >= 2
        ? h("div", { class: "card span-2" },
            h("h3", { class: "card-title" }, "Précision partie après partie"),
            h("div", { class: "chart-wrap" }, lineChart(perGame.map((g, i) => ({ x: i, y: g.accuracy ?? 0, title: `${(g.accuracy ?? 0).toFixed(1)} %` })))),
          )
        : null,
    ),
    h("div", { class: "card" },
      h("h3", { class: "card-title" }, "Parties"),
      h("ul", { class: "game-list tall" }, p.games.map((g) =>
        h("li", {}, h("button", { class: "game-item", type: "button", onClick: () => onOpenGame(g.pgn, p.platform, g.color) },
          h("span", { class: "res", dataset: { r: g.result } }),
          h("span", {}, h("span", { class: "players" }, `${g.white} (${g.whiteElo ?? "?"}) – ${g.black} (${g.blackElo ?? "?"})`), h("br"), h("span", { class: "meta" }, `${dateFmt(g.date)} · ${Object.hasOwn(TIME_CLASS_FR, g.timeClass) ? TIME_CLASS_FR[g.timeClass] : g.timeClass}`)),
          h("span", { class: "meta" }, "Analyser"),
        )),
      )),
    ),
  );
}

function batchCard(p) {
  const done = p.analyzed?.length ?? 0;
  const card = h("div", { class: "card batch" },
    h("div", {},
      h("h3", { class: "card-title" }, "Analyse approfondie du profil"),
      h("p", { class: "hint" }, done
        ? `${done} parties analysées par Stockfish. Le Coach peut maintenant faire un diagnostic sur l'ensemble (onglet Coach → « Mon profil »).`
        : "Stockfish analyse vos dernières parties (mode rapide) pour calculer votre précision moyenne, un Elo estimé plus fiable et vos faiblesses récurrentes."),
    ),
    h("div", { class: "row" },
      h("select", { class: "input", id: "batch-n", "aria-label": "Nombre de parties" }, [5, 10, 20].map((n) => h("option", { value: n, selected: n === 10 }, `${n} parties`))),
      h("button", { class: "btn btn-primary", type: "button", id: "batch-go", onClick: () => runBatch(Number($("#batch-n").value)) }, done ? "Relancer" : "Lancer l'analyse"),
    ),
    h("div", { class: "progress-bar", id: "batch-bar", hidden: true }, h("div", { class: "progress-fill" })),
    h("p", { class: "progress-detail", id: "batch-detail" }),
  );
  return card;
}

/**
 * Enregistre les parties analysées dans le profil… seulement si c'est toujours
 * le même profil (un autre pseudo a pu être chargé pendant l'analyse).
 */
function saveAnalyzed(p, analyzed) {
  const now = store.get().profile;
  if (now?.user === p.user && now?.platform === p.platform) store.set({ profile: { ...now, analyzed } });
}

async function runBatch(n) {
  const state = store.get();
  const p = state.profile;
  if (!p || batch) return;
  batch = new AbortController();
  batchUser = p.user;
  const bar = $("#batch-bar"), fill = $(".progress-fill", bar), detail = $("#batch-detail");
  const btn = $("#batch-go");
  bar.hidden = false;
  btn.textContent = "Annuler";
  btn.onclick = () => batch?.abort();
  document.dispatchEvent(new CustomEvent("analyse:engine", { detail: { busy: true, label: "analyse du profil…" } }));

  const picked = p.games.slice(0, n);
  const analyzed = [];
  try {
    for (let k = 0; k < picked.length; k++) {
      const g = picked[k];
      let game;
      try {
        game = parseGame(g.pgn, p.platform);
      } catch {
        continue;
      }
      const analysis = await analyzeGame(game, {
        depthKey: "fast",
        signal: batch.signal,
        onProgress: (d, t) => {
          fill.style.width = `${((k + d / t) / picked.length) * 100}%`;
          detail.textContent = `Partie ${k + 1} / ${picked.length} · position ${d} / ${t}`;
        },
      });
      analyzed.push({ game, analysis, color: g.color, meta: g });
    }
    saveAnalyzed(p, analyzed);
    toast(`${analyzed.length} parties analysées : le Coach a mis à jour votre diagnostic.`);
  } catch (e) {
    if (e.name !== "AbortError") toast(e.message || "L'analyse en lot a échoué.", { kind: "error" });
    else toast("Analyse du profil annulée.");
    // On garde aussi les parties déjà analysées lors d'un lot précédent : annuler ne doit rien effacer.
    if (analyzed.length) saveAnalyzed(p, [...analyzed, ...(p.analyzed ?? []).slice(analyzed.length)]);
    else if (store.get().route === "profil") render(store.get());
  } finally {
    batch = null;
    document.dispatchEvent(new CustomEvent("analyse:engine", { detail: { busy: false, label: "prêt" } }));
  }
}
