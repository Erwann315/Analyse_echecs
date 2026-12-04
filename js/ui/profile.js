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
import { t } from "../i18n/index.js";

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

function wdl(r) {
  const w = r.n ? (r.win / r.n) * 100 : 0, d = r.n ? (r.draw / r.n) * 100 : 0;
  return h("div", { class: "wdl", title: t("{w} victoires · {d} nulles · {l} défaites", { w: r.win, d: r.draw, l: r.loss }) },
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
      h("h2", { class: "display" }, t("Aucun profil chargé")),
      h("p", {}, t("Entrez votre pseudo Chess.com ou Lichess sur l'accueil : vos dernières parties publiques apparaîtront ici.")),
      h("a", { class: "btn btn-primary", href: "#/accueil" }, t("Charger mon profil")),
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
        h("p", { class: "eyebrow" }, p.platform === "chesscom" ? t("Profil Chess.com") : t("Profil Lichess")),
        h("h1", { class: "display" }, p.user),
        h("p", { class: "hint" }, t("{n} parties, du {debut} au {fin}", { n: st.total.n, debut: dateFmt(st.first), fin: dateFmt(st.last) })),
      ),
    ),
    h("div", { class: "kpis" },
      kpi(t("Score"), pct(st.total.score), t("{w} V · {d} N · {l} D", { w: st.total.win, d: st.total.draw, l: st.total.loss })),
      kpi(t("Avec les Blancs"), pct(st.byColor.w.score), t("{n} parties", { n: st.byColor.w.n })),
      kpi(t("Avec les Noirs"), pct(st.byColor.b.score), t("{n} parties", { n: st.byColor.b.n })),
      kpi(t("Série en cours"), `${st.streak.n}`, { win: t("victoire(s)"), loss: t("défaite(s)"), draw: t("nulle(s)") }[st.streak.type] ?? ""),
      kpi(t("Précision moyenne"), avgAcc != null ? `${avgAcc.toFixed(1)} %` : "–", perGame.length ? t("sur {n} parties analysées", { n: perGame.length }) : t("analyse en lot requise")),
      kpi(t("Elo estimé"), elo ? `${elo.value}` : "–", elo ? `${elo.low} – ${elo.high} · ${{ faible: t("fiabilité faible"), moyenne: t("fiabilité moyenne"), bonne: t("fiabilité bonne") }[elo.confidence] ?? elo.confidence}` : ""),
    ),
    batchCard(p),
    h("div", { class: "stats-grid" },
      h("div", { class: "card span-2" },
        h("h3", { class: "card-title" }, t("Évolution du classement") + (st.mainTimeClass ? " · " + (st.byTimeClass[0]?.label ?? "") : "")),
        st.ratings.length >= 2
          ? h("div", { class: "chart-wrap" }, lineChart(st.ratings.map((r) => ({ x: +r.date, y: r.rating, title: `${r.rating} — ${dateFmt(r.date)}` }))))
          : h("p", { class: "hint" }, t("Pas assez de parties classées pour tracer une courbe.")),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, t("Par cadence")),
        h("ul", { class: "rows" }, st.byTimeClass.map((t) => h("li", {}, h("span", {}, t.label), wdl(t), h("b", { class: "num" }, pct(t.score)), h("span", { class: "hint" }, `${t.n}`)))),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, t("Moment de la journée")),
        h("ul", { class: "rows" }, st.hours.map((t) => h("li", {}, h("span", {}, t.label), wdl(t), h("b", { class: "num" }, pct(t.score)), h("span", { class: "hint" }, `${t.n}`)))),
        st.tilt ? h("p", { class: "hint" + (st.tilt.score < st.total.score - 10 ? " warn" : "") }, (st.tilt.score < st.total.score - 10
          ? t("Juste après une défaite (moins de 30 min) : {score} de score sur {n} parties — attention au « tilt », faites une pause après une défaite.", { score: pct(st.tilt.score), n: st.tilt.n })
          : t("Juste après une défaite (moins de 30 min) : {score} de score sur {n} parties.", { score: pct(st.tilt.score), n: st.tilt.n }))) : null,
      ),
      h("div", { class: "card span-2" },
        h("h3", { class: "card-title" }, t("Vos ouvertures")),
        st.openings.length
          ? h("table", { class: "table" },
              h("thead", {}, h("tr", {}, h("th", {}, t("Ouverture")), h("th", {}, t("Parties")), h("th", {}, t("Résultats")), h("th", {}, t("Score")), h("th", {}, t("Blancs")), h("th", {}, t("Noirs")))),
              h("tbody", {}, st.openings.map((o) => h("tr", {},
                h("td", {}, o.name), h("td", { class: "num" }, String(o.n)), h("td", {}, wdl(o)),
                h("td", { class: "num" + (o.score < 40 ? " bad" : o.score >= 60 ? " good" : "") }, pct(o.score)),
                h("td", { class: "num" }, o.byColor.w.n ? pct(o.byColor.w.score) : "–"),
                h("td", { class: "num" }, o.byColor.b.n ? pct(o.byColor.b.score) : "–"),
              ))),
            )
          : h("p", { class: "hint" }, t("Ouvertures non renseignées dans ces parties.")),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, t("Comment vous gagnez")),
        h("ul", { class: "plain-list" }, st.winsBy.map((t) => h("li", {}, t.label, h("b", { class: "num" }, String(t.n))))),
      ),
      h("div", { class: "card" },
        h("h3", { class: "card-title" }, t("Comment vous perdez")),
        h("ul", { class: "plain-list" }, st.lossesBy.map((t) => h("li", {}, t.label, h("b", { class: "num" }, String(t.n))))),
      ),
      perGame.length >= 2
        ? h("div", { class: "card span-2" },
            h("h3", { class: "card-title" }, t("Précision partie après partie")),
            h("div", { class: "chart-wrap" }, lineChart(perGame.map((g, i) => ({ x: i, y: g.accuracy ?? 0, title: `${(g.accuracy ?? 0).toFixed(1)} %` })))),
          )
        : null,
    ),
    h("div", { class: "card" },
      h("h3", { class: "card-title" }, t("Parties")),
      h("ul", { class: "game-list tall" }, p.games.map((g) =>
        h("li", {}, h("button", { class: "game-item", type: "button", onClick: () => onOpenGame(g.pgn, p.platform, g.color) },
          h("span", { class: "res", dataset: { r: g.result } }),
          h("span", {}, h("span", { class: "players" }, `${g.white} (${g.whiteElo ?? "?"}) – ${g.black} (${g.blackElo ?? "?"})`), h("br"), h("span", { class: "meta" }, `${dateFmt(g.date)} · ${Object.hasOwn(TIME_CLASS_FR, g.timeClass) ? TIME_CLASS_FR[g.timeClass] : g.timeClass}`)),
          h("span", { class: "meta" }, t("Analyser")),
        )),
      )),
    ),
  );
}

function batchCard(p) {
  const done = p.analyzed?.length ?? 0;
  const card = h("div", { class: "card batch" },
    h("div", {},
      h("h3", { class: "card-title" }, t("Analyse approfondie du profil")),
      h("p", { class: "hint" }, done
        ? t("{n} parties analysées par Stockfish. Le Coach peut maintenant faire un diagnostic sur l'ensemble (onglet Coach → « Mon profil »).", { n: done })
        : t("Stockfish analyse vos dernières parties (mode rapide) pour calculer votre précision moyenne, un Elo estimé plus fiable et vos faiblesses récurrentes.")),
    ),
    h("div", { class: "row" },
      h("select", { class: "input", id: "batch-n", "aria-label": t("Nombre de parties") }, [5, 10, 20].map((n) => h("option", { value: n, selected: n === 10 }, t("{n} parties", { n })))),
      h("button", { class: "btn btn-primary", type: "button", id: "batch-go", onClick: () => runBatch(Number($("#batch-n").value)) }, done ? t("Relancer") : t("Lancer l'analyse")),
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
  btn.textContent = t("Annuler");
  btn.onclick = () => batch?.abort();
  document.dispatchEvent(new CustomEvent("analyse:engine", { detail: { busy: true, label: t("analyse du profil…") } }));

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
        onProgress: (d, total) => {
          fill.style.width = `${((k + d / total) / picked.length) * 100}%`;
          detail.textContent = t("Partie {k} / {n} · position {d} / {total}", { k: k + 1, n: picked.length, d, total });
        },
      });
      analyzed.push({ game, analysis, color: g.color, meta: g });
    }
    saveAnalyzed(p, analyzed);
    toast(t("{n} parties analysées : le Coach a mis à jour votre diagnostic.", { n: analyzed.length }));
  } catch (e) {
    if (e.name !== "AbortError") toast(e.message || t("L'analyse en lot a échoué."), { kind: "error" });
    else toast(t("Analyse du profil annulée."));
    // On garde aussi les parties déjà analysées lors d'un lot précédent : annuler ne doit rien effacer.
    if (analyzed.length) saveAnalyzed(p, [...analyzed, ...(p.analyzed ?? []).slice(analyzed.length)]);
    else if (store.get().route === "profil") render(store.get());
  } finally {
    batch = null;
    document.dispatchEvent(new CustomEvent("analyse:engine", { detail: { busy: false, label: t("prêt") } }));
  }
}
