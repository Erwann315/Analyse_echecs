/**
 * Écran Profil : bilan multi-parties d'un joueur Chess.com / Lichess,
 * + analyse en LOT des parties CHOISIES (filtres + cases à cocher) pour nourrir le Coach,
 * résumée par statistique : moyenne, médiane, max et min.
 */
import { $, h, mount, toast, formatDate } from "../utils/dom.js";
import { store } from "../state/store.js";
import { computeProfileStats, TIME_CLASS_FR } from "../stats/profileStats.js";
import { computeGameStats } from "../stats/gameStats.js";
import { estimateElo } from "../stats/eloEstimate.js";
import { parseGame } from "../core/game.js";
import { analyzeGame } from "../core/analyzer.js";
import { lineChart } from "../render/charts.js";
import { loadFilters, saveFilters, filterGames, summarizeGames, toCsv, BATCH_STATS, RESULTS, PERIODS } from "../stats/batchSelect.js";
import { downloadText } from "../core/pgnExport.js";
import { kpi } from "./stats.js";
import { t, lang } from "../i18n/index.js";

let batch = null; // AbortController de l'analyse en lot
let batchUser = null; // pseudo analysé par le lot en cours
let onOpenGame = () => {};
let filters = loadFilters();
let unchecked = new Set(); // parties décochées à la main (indices dans profile.games)
let uncheckedFor = null; // profil auquel `unchecked` se rapporte
let segment = "all"; // parties prises en compte dans le tableau des statistiques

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
  // Du plus ancien au plus récent : la courbe se lit de gauche à droite.
  const accPoints = analyzed
    .map((a, i) => ({ x: +a.meta.date, y: perGame[i].accuracy, title: `${perGame[i].accuracy?.toFixed(1)} % — ${dateFmt(a.meta.date)}` }))
    .filter((pt) => pt.y != null)
    .sort((a, b) => a.x - b.x);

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
    summaryCard(p, perGame),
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
          ? h("div", { class: "table-scroll" }, h("table", { class: "table" },
              h("thead", {}, h("tr", {}, h("th", {}, t("Ouverture")), h("th", {}, t("Parties")), h("th", {}, t("Résultats")), h("th", {}, t("Score")), h("th", {}, t("Blancs")), h("th", {}, t("Noirs")))),
              h("tbody", {}, st.openings.map((o) => h("tr", {},
                h("td", {}, o.name), h("td", { class: "num" }, String(o.n)), h("td", {}, wdl(o)),
                h("td", { class: "num" + (o.score < 40 ? " bad" : o.score >= 60 ? " good" : "") }, pct(o.score)),
                h("td", { class: "num" }, o.byColor.w.n ? pct(o.byColor.w.score) : "–"),
                h("td", { class: "num" }, o.byColor.b.n ? pct(o.byColor.b.score) : "–"),
              ))),
            ))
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
      accPoints.length >= 2
        ? h("div", { class: "card span-2" },
            h("h3", { class: "card-title" }, t("Précision partie après partie")),
            h("div", { class: "chart-wrap" }, lineChart(accPoints)),
          )
        : null,
    ),
  );
}

const tcLabel = (tc) => (Object.hasOwn(TIME_CLASS_FR, tc) ? TIME_CLASS_FR[tc] : tc || "?");

const SEGMENTS = [["all", t("Toutes")], ["w", t("Blancs")], ["b", t("Noirs")], ["win", t("Victoires")], ["draw", t("Nulles")], ["loss", t("Défaites")]];
const inSegment = (a, seg) => seg === "all" || a.meta.color === seg || a.meta.result === seg;

/**
 * Moyenne, médiane, max, min et tendance de chaque statistique importante des parties analysées,
 * sur toutes les parties ou seulement les Blancs, les Noirs, les victoires… (pilules au-dessus du tableau).
 */
function summaryCard(p, perGame) {
  const all = p.analyzed ?? [];
  if (!perGame.length) return null;
  const nIn = (seg) => all.filter((a) => inSegment(a, seg)).length;
  if (!nIn(segment)) segment = "all";
  const body = h("div", { class: "table-scroll" });
  // Changer de pilule ne redessine que le tableau : le focus reste sur la pilule.
  const show = () => {
    const idx = all.flatMap((a, i) => (inSegment(a, segment) ? [i] : []));
    mount(body, statsTable(p, idx.map((i) => all[i]), idx.map((i) => perGame[i])));
  };
  const card = h("div", { class: "card summary" },
    h("div", { class: "summary-head" },
      h("h3", { class: "card-title" }, t("Vos statistiques sur {n} parties analysées", { n: perGame.length })),
      h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: () => exportCsv(p, all, perGame) }, t("Exporter (CSV)")),
    ),
    h("p", { class: "hint" }, t("Médiane : la valeur du milieu, moins sensible qu'une moyenne à une partie exceptionnelle. Tendance : vos parties les plus récentes comparées aux plus anciennes. Cliquez sur un max ou un min pour ouvrir la partie.")),
    perGame.length >= 2
      ? h("fieldset", { class: "summary-segs" }, h("legend", { class: "field-label" }, t("Parties prises en compte")),
          h("div", { class: "toggles" }, SEGMENTS.filter(([seg]) => nIn(seg)).map(([seg, label]) =>
            toggle(`${label} · ${nIn(seg)}`, seg === segment, () => { segment = seg; show(); }, "radio", "summary-seg"))))
      : null,
    body,
  );
  show();
  return card;
}

function statsTable(p, analyzed, perGame) {
  const rows = summarizeGames(perGame, analyzed.map((a) => +a.meta.date));
  const fmt = (stat, v, exact) => (Number.isInteger(v) && exact ? String(v) : v.toFixed(stat.digits)) + stat.unit;
  const tone = (stat, up) => (stat.better == null ? "" : up === (stat.better === "high") ? " good" : " bad");
  // Max / min : un lien vers la partie concernée, coloré si la statistique a un « bon » sens.
  const extreme = (stat, sum, kind) => {
    const v = sum[kind], a = analyzed[sum[kind + "At"]];
    return h("td", { class: "num" + (sum.max === sum.min ? "" : tone(stat, kind === "max")) },
      h("button", { class: "cell-link", type: "button", title: t("Ouvrir la partie du {date}", { date: formatDate(a.meta.date, { day: "numeric", month: "short" }) }),
        onClick: () => onOpenGame(a.meta.pgn, p.platform, a.meta.color) }, fmt(stat, v, true)));
  };
  // Tendance : ↗ / ↘ et l'écart, vert si c'est un progrès, rouge sinon ; « – » sous 4 parties.
  const trendCell = (stat, tr) => {
    if (!tr) return h("td", { class: "num hint" }, "–");
    const r = Number(tr.delta.toFixed(stat.digits));
    return h("td", { class: "num" + (r ? tone(stat, r > 0) : ""), title: t("Moyenne de vos {n} parties les plus récentes comparée à vos {n} plus anciennes", { n: tr.half }) },
      h("span", { "aria-hidden": "true" }, r > 0 ? "↗ " : r < 0 ? "↘ " : "→ "), (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(stat.digits) + stat.unit);
  };
  return h("table", { class: "table summary-table" },
    h("thead", {}, h("tr", {},
      h("th", { scope: "col" }, t("Statistique")),
      h("th", { scope: "col", class: "num" }, t("Moyenne")),
      h("th", { scope: "col", class: "num" }, t("Médiane")),
      h("th", { scope: "col", class: "num" }, t("Max")),
      h("th", { scope: "col", class: "num" }, t("Min")),
      h("th", { scope: "col", class: "num" }, t("Tendance")),
    )),
    h("tbody", {}, rows.map(({ stat, sum, trend }) => h("tr", {},
      h("th", { scope: "row" }, stat.label, sum.n < perGame.length ? h("span", { class: "hint" }, " · " + t("{n} parties", { n: sum.n })) : null),
      h("td", { class: "num" }, fmt(stat, sum.mean, false)),
      h("td", { class: "num" }, fmt(stat, sum.median, false)),
      extreme(stat, sum, "max"),
      extreme(stat, sum, "min"),
      trendCell(stat, trend),
    ))),
  );
}

/** Une ligne par partie analysée, toutes les statistiques : à ouvrir dans Excel, LibreOffice ou Google Sheets. */
function exportCsv(p, analyzed, perGame) {
  const res = { win: t("Victoire"), draw: t("Nulle"), loss: t("Défaite") };
  const day = (d) => (Number.isFinite(+d) && +d > 0 ? new Date(+d).toISOString().slice(0, 10) : "");
  const header = [t("Date"), t("Blancs"), t("Noirs"), t("Couleur"), t("Résultat"), t("Cadence"), ...BATCH_STATS.map((s) => s.label)];
  const rows = analyzed.map((a, i) => {
    const g = a.meta;
    return [day(g.date), g.white, g.black, g.color === "w" ? t("Blancs") : t("Noirs"), res[g.result] ?? "", tcLabel(g.timeClass),
      ...BATCH_STATS.map((s) => { const v = s.get(perGame[i]); return Number.isFinite(v) ? Number(v.toFixed(s.digits)) : null; })];
  });
  // Excel en français / espagnol attend « ; » et la virgule décimale ; l'octet BOM lui fait lire l'UTF-8.
  const csv = toCsv(header, rows, lang === "en" ? {} : { sep: ";", decimal: "," });
  downloadText(`analyse-${String(p.user).replace(/[^\w-]/g, "_").slice(0, 40)}.csv`, "\uFEFF" + csv, "text/csv;charset=utf-8");
}

/** Cases « pilule » : une case à cocher stylée, accessible au clavier. */
const toggle = (label, checked, onChange, type = "checkbox", name) =>
  h("label", { class: "toggle" }, h("input", { type, name, checked, onChange: (e) => onChange(e.target.checked) }), h("span", {}, label));

function batchCard(p) {
  const key = `${p.platform}:${p.user}`;
  if (uncheckedFor !== key) { unchecked = new Set(); uncheckedFor = key; }
  const done = p.analyzed?.length ?? 0;
  const tcs = [...new Set(p.games.map((g) => g.timeClass))];
  const nOf = (pred) => p.games.filter(pred).length;
  const set = (patch) => { filters = { ...filters, ...patch }; saveFilters(filters); refresh(); };

  const head = h("p", { class: "batch-count", "aria-live": "polite" });
  const list = h("ul", { class: "pick-list" });
  const go = h("button", { class: "btn btn-primary", type: "button", id: "batch-go" });

  let matched = [];
  const selected = () => matched.filter((i) => !unchecked.has(i));
  // Compteur et bouton seulement : cocher une partie ne redessine pas la liste (le focus et le défilement restent en place).
  function count() {
    const k = selected().length, total = p.games.length;
    head.textContent = (matched.length === 1 ? t("1 partie correspond sur {total} chargées", { total }) : t("{n} parties correspondent sur {total} chargées", { n: matched.length, total }))
      + " · " + (k === 1 ? t("1 cochée") : t("{k} cochées", { k }));
    if (!batch) {
      go.disabled = !k;
      go.textContent = k === 1 ? t("Analyser 1 partie") : t("Analyser {n} parties", { n: k });
    }
  }
  function refresh() {
    matched = filterGames(p.games, filters);
    const acc = new Map((p.analyzed ?? []).map((a) => [a.meta, a.accuracy]));
    mount(list, matched.length
      ? matched.map((i) => pickRow(p, i, !unchecked.has(i), acc.get(p.games[i]), (on, row) => {
          on ? unchecked.delete(i) : unchecked.add(i);
          row.classList.toggle("is-off", !on);
          count();
        }))
      : h("li", { class: "hint" }, t("Aucune partie ne correspond : élargissez la période ou cochez d'autres cadences.")));
    count();
  }
  go.addEventListener("click", () => (batch ? batch.abort() : runBatch(selected())));

  const card = h("div", { class: "card batch" },
    h("div", {},
      h("h3", { class: "card-title" }, t("Analyse approfondie du profil")),
      h("p", { class: "hint" }, done
        ? t("{n} parties analysées par Stockfish. Le Coach peut maintenant faire un diagnostic sur l'ensemble (onglet Coach → « Mon profil »).", { n: done })
        : t("Choisissez les parties : Stockfish les analyse (mode rapide) pour calculer vos statistiques, un Elo estimé plus fiable et vos faiblesses récurrentes.")),
    ),
    h("div", { class: "batch-filters" },
      h("fieldset", {}, h("legend", {}, t("Cadences")),
        h("div", { class: "toggles" }, tcs.map((tc) => toggle(`${tcLabel(tc)} · ${nOf((g) => g.timeClass === tc)}`, !filters.excludedTc.includes(tc),
          (on) => set({ excludedTc: on ? filters.excludedTc.filter((x) => x !== tc) : [...filters.excludedTc, tc] }))))),
      h("fieldset", {}, h("legend", {}, t("Résultat")),
        h("div", { class: "toggles" }, RESULTS.map((r) => toggle({ win: t("Victoires"), draw: t("Nulles"), loss: t("Défaites") }[r], filters.results.includes(r),
          (on) => set({ results: on ? [...filters.results, r] : filters.results.filter((x) => x !== r) }))))),
      h("fieldset", {}, h("legend", {}, t("Couleur")),
        h("div", { class: "toggles" }, [["both", t("Les deux")], ["w", t("Blancs")], ["b", t("Noirs")]].map(([c, label]) =>
          toggle(label, filters.color === c, () => set({ color: c }), "radio", "batch-color")))),
      h("label", { class: "field" }, h("span", { class: "field-label" }, t("Période")),
        h("select", { class: "input", onChange: (e) => set({ days: Number(e.target.value) }) },
          PERIODS.map((d) => h("option", { value: d, selected: d === filters.days },
            d ? t("{n} derniers jours", { n: d }) : t("Toutes les parties chargées"))))),
    ),
    h("div", { class: "batch-head" }, head,
      h("div", { class: "row" },
        h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: () => { unchecked = new Set(); refresh(); } }, t("Tout cocher")),
        h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: () => { unchecked = new Set(matched); refresh(); } }, t("Tout décocher")),
      ),
    ),
    list,
    h("div", { class: "batch-go" }, go),
    h("div", { class: "progress-bar", id: "batch-bar", hidden: true }, h("div", { class: "progress-fill" })),
    h("p", { class: "progress-detail", id: "batch-detail" }),
  );
  if (batch) go.textContent = t("Annuler");
  refresh();
  return card;
}

/** Une partie de la liste : case à cocher, résultat, adversaires, date, cadence, précision si déjà analysée. */
function pickRow(p, i, on, accuracy, onToggle) {
  const g = p.games[i];
  const date = formatDate(g.date, { day: "numeric", month: "short", year: "numeric" });
  return h("li", { class: "pick" + (on ? "" : " is-off") },
    h("label", { class: "pick-main" },
      h("input", { type: "checkbox", checked: on, onChange: (e) => onToggle(e.target.checked, e.target.closest(".pick")), "aria-label": t("Inclure la partie du {date}", { date }) }),
      h("span", { class: "res", dataset: { r: g.result } }),
      h("span", {},
        h("span", { class: "players" }, `${g.white} (${g.whiteElo ?? "?"}) – ${g.black} (${g.blackElo ?? "?"})`), h("br"),
        h("span", { class: "meta" }, `${date} · ${tcLabel(g.timeClass)} · ${g.color === "w" ? t("Blancs") : t("Noirs")}`),
      ),
      accuracy != null ? h("span", { class: "num acc", title: t("Précision") }, `${accuracy.toFixed(1)} %`) : null,
    ),
    h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: () => onOpenGame(g.pgn, p.platform, g.color) }, t("Ouvrir")),
  );
}

/**
 * Enregistre les parties analysées dans le profil… seulement si c'est toujours
 * le même profil (un autre pseudo a pu être chargé pendant l'analyse).
 */
function saveAnalyzed(p, analyzed) {
  const now = store.get().profile;
  if (now?.user === p.user && now?.platform === p.platform) store.set({ profile: { ...now, analyzed } });
}

/** Temps restant estimé (au rythme des parties déjà analysées). */
const eta = (ms) => (ms < 60_000 ? t("moins d'une minute restante") : t("environ {n} min restantes", { n: Math.round(ms / 60_000) }));

async function runBatch(indices) {
  const state = store.get();
  const p = state.profile;
  if (!p || batch) return;
  batch = new AbortController();
  batchUser = p.user;
  const bar = $("#batch-bar"), fill = $(".progress-fill", bar), detail = $("#batch-detail");
  const btn = $("#batch-go");
  bar.hidden = false;
  btn.textContent = t("Annuler");
  document.dispatchEvent(new CustomEvent("analyse:engine", { detail: { busy: true, label: t("analyse du profil…") } }));

  const picked = indices.map((i) => p.games[i]).filter(Boolean);
  // Une partie déjà analysée dans ce profil est reprise telle quelle : seules les nouvelles passent par Stockfish.
  const have = new Map((p.analyzed ?? []).map((a) => [a.meta, a]));
  const todo = picked.filter((g) => !have.has(g)).length;
  const t0 = performance.now();
  let doneN = 0;
  const analyzed = [];
  try {
    for (const g of picked) {
      const old = have.get(g);
      if (old) { analyzed.push(old); continue; }
      let game;
      try {
        game = parseGame(g.pgn, p.platform);
      } catch {
        doneN++;
        continue;
      }
      const analysis = await analyzeGame(game, {
        depthKey: "fast",
        signal: batch.signal,
        onProgress: (d, total) => {
          const frac = doneN + d / total, ms = performance.now() - t0;
          fill.style.width = `${(frac / todo) * 100}%`;
          detail.textContent = t("Partie {k} / {n} · position {d} / {total}", { k: doneN + 1, n: todo, d, total }) + (ms > 4000 && frac > 0 ? " · " + eta((ms / frac) * (todo - frac)) : "");
        },
      });
      doneN++;
      analyzed.push({ game, analysis, color: g.color, meta: g, accuracy: analysis.accuracy[g.color] });
    }
    saveAnalyzed(p, analyzed);
    toast(t("{n} parties analysées : le Coach a mis à jour votre diagnostic.", { n: analyzed.length }));
  } catch (e) {
    if (e.name !== "AbortError") toast(e.message || t("L'analyse en lot a échoué."), { kind: "error" });
    else toast(t("Analyse du profil annulée."));
    // On garde aussi les parties déjà analysées lors d'un lot précédent : annuler ne doit rien effacer.
    if (analyzed.length) saveAnalyzed(p, [...analyzed, ...(p.analyzed ?? []).filter((a) => !analyzed.some((b) => b.meta === a.meta))]);
  } finally {
    batch = null;
    document.dispatchEvent(new CustomEvent("analyse:engine", { detail: { busy: false, label: t("prêt") } }));
    // Redessine APRÈS batch = null : sinon le bouton resterait sur « Annuler ».
    if (store.get().route === "profil") render(store.get());
  }
}
