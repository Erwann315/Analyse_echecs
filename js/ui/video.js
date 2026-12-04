/**
 * Écran Montage vidéo : aperçu en direct + réglages + export.
 */
import { $, h, mount, toast } from "../utils/dom.js";
import { store } from "../state/store.js";
import { FORMATS, drawFrame, loadPieceImages, readPalette } from "../video/renderer.js";
import { buildTimeline } from "../video/timeline.js";
import { recordVideo, pickFormat } from "../video/recorder.js";
import { emptyState } from "./stats.js";
import { readJson, sanitizeLike, oneOf, num, str } from "../utils/validate.js";
import { formatClock, moveLabel } from "../core/game.js";
import { t } from "../i18n/index.js";

const KEY = "analyse:video";
const DEFAULTS = {
  format: "16:9", secondsPerMove: 1.2, mode: "all", slowOnKey: true, animate: true, sound: true,
  evalBar: "left", evalNumbers: true, badges: true, badgesKeyOnly: false, arrow: true,
  caption: true, captionCategory: true, captionDetail: true, graph: true, banners: true,
  intro: true, outro: true, title: "", watermark: "Analysé", flipped: false, fromPly: 0, toPly: null,
};

const PRESETS = {
  [t("Analyse complète")]: {},
  [t("Short vertical")]: { format: "9:16", mode: "key", secondsPerMove: 0.9, graph: false, captionDetail: true, evalBar: "left" },
  [t("Sans spoiler")]: { evalBar: "none", badges: false, arrow: false, captionCategory: false, graph: false },
  [t("Partie seule")]: { evalBar: "none", badges: false, arrow: false, caption: true, captionCategory: false, graph: false, intro: false, outro: false, watermark: "" },
};

let opts = load();
let playing = false;
let pos = 0; // temps de lecture, en secondes
let raf = 0;
let lastTs = 0;
let scene = null;
let exportCtl = null;
let lastUrl = null; // URL du dernier export (à révoquer pour libérer la mémoire)

function load() {
  // Options relues du stockage = NON FIABLES : chaque clé est bornée à son type et à ses valeurs permises.
  return sanitizeLike(readJson(KEY, {}), DEFAULTS, {
    format: (v) => oneOf(v, Object.keys(FORMATS), DEFAULTS.format),
    mode: (v) => oneOf(v, ["all", "key"], DEFAULTS.mode),
    evalBar: (v) => oneOf(v, ["left", "right", "none"], DEFAULTS.evalBar),
    secondsPerMove: (v) => num(v, 0.3, 3, DEFAULTS.secondsPerMove),
    title: (v) => str(v, 60, ""),
    watermark: (v) => str(v, 60, DEFAULTS.watermark),
    fromPly: () => 0,
    toPly: () => null,
  });
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...opts, toPly: null, fromPly: 0 }));
  } catch {
    /* ignore */
  }
}

export function initVideo() {
  store.on((state, changed) => {
    // Nouvelle partie : la plage « du coup … au coup … » de l'ancienne n'a plus de sens.
    if (changed.includes("game")) opts = { ...opts, fromPly: 0, toPly: null };
    if (changed.includes("route")) {
      if (state.route === "video") render();
      else stop();
    } else if (state.route === "video" && changed.some((k) => ["game", "analysis", "settings"].includes(k))) render();
  });
}

async function render() {
  // Pas de reconstruction pendant un export : elle détacherait le bouton et le lien de téléchargement.
  if (exportCtl) return;
  const root = $("#video-root");
  const { game, analysis } = store.get();
  stop();
  if (!game) return mount(root, emptyState(t("Rien à monter pour l'instant"), t("Importez et analysez une partie : vous pourrez ensuite en faire une vidéo animée.")));
  await loadPieceImages();
  await document.fonts?.ready;

  const fmt = FORMATS[opts.format];
  const canvas = h("canvas", { class: "video-canvas", width: fmt.w, height: fmt.h, "aria-label": t("Aperçu du montage") });
  const scrub = h("input", { type: "range", min: 0, max: 1000, value: 0, class: "scrub", "aria-label": t("Position dans la vidéo") });
  const timeLabel = h("span", { class: "num hint" }, "0:00");
  const playBtn = h("button", { class: "btn btn-ghost", type: "button" }, t("▶ Lecture"));
  const support = pickFormat();

  mount(root,
    h("header", { class: "screen-head" },
      h("div", {},
        h("h1", { class: "display" }, t("Votre partie, en film")),
        !analysis ? h("p", { class: "hint warn" }, t("Astuce : attendez la fin de l'analyse pour afficher l'évaluation et les catégories.")) : null,
      ),
      h("div", { class: "row" }, Object.keys(PRESETS).map((name) =>
        h("button", { class: "btn btn-ghost", type: "button", onClick: () => { opts = { ...DEFAULTS, title: opts.title, ...PRESETS[name] }; save(); render(); } }, name))),
    ),
    h("div", { class: "video-layout" },
      h("div", { class: "video-stage" },
        h("div", { class: "canvas-frame", style: { "aspect-ratio": `${fmt.w} / ${fmt.h}` } }, canvas),
        h("div", { class: "row player" }, playBtn, scrub, timeLabel),
        h("div", { class: "card export" },
          h("div", {},
            h("h3", { class: "card-title" }, t("Exporter")),
            h("p", { class: "hint" }, support
              ? t("Format de sortie : {ext} · {w}×{h} · 30 i/s. L'export se fait en temps réel : gardez cet onglet visible.", { ext: support.ext.toUpperCase(), w: fmt.w, h: fmt.h })
              : t("Votre navigateur ne permet pas l'enregistrement vidéo.")),
          ),
          h("div", { class: "progress-bar", id: "export-bar", hidden: true }, h("div", { class: "progress-fill" })),
          h("div", { class: "row" },
            h("button", { class: "btn btn-primary", type: "button", id: "export-go", disabled: !support, onClick: () => doExport() }, t("🎬 Générer la vidéo")),
            h("span", { id: "export-out" }),
          ),
        ),
      ),
      settingsPanel(game),
    ),
  );

  scene = { game, analysis, palette: readPalette(), options: opts, timeline: buildTimeline(game, analysis, opts) };
  const ctx = canvas.getContext("2d");
  const total = scene.timeline.duration;
  const paint = () => {
    drawFrame(ctx, pos, scene);
    scrub.value = String(Math.round((pos / total) * 1000));
    timeLabel.textContent = `${formatClock(pos)} / ${formatClock(total)}`;
  };
  pos = Math.min(pos, total);
  paint();

  const loop = (ts) => {
    if (!playing) return;
    pos += (ts - (lastTs || ts)) / 1000;
    lastTs = ts;
    if (pos >= total) { pos = total; setPlaying(false); }
    paint();
    raf = requestAnimationFrame(loop);
  };
  const setPlaying = (on) => {
    playing = on;
    playBtn.textContent = on ? t("⏸ Pause") : t("▶ Lecture");
    if (on) {
      if (pos >= total) pos = 0;
      lastTs = 0;
      raf = requestAnimationFrame(loop);
    } else cancelAnimationFrame(raf);
  };
  playBtn.addEventListener("click", () => setPlaying(!playing));
  scrub.addEventListener("input", () => {
    setPlaying(false);
    pos = (Number(scrub.value) / 1000) * total;
    paint();
  });
}

function stop() {
  playing = false;
  cancelAnimationFrame(raf);
}

/* ───────── Panneau de réglages (généré à partir d'une description) ───────── */

function settingsPanel(game) {
  const n = game.plies.length;
  const moveOpts = game.plies.map((p, i) => ({ v: i, l: moveLabel(p) }));
  const groups = [
    [t("Format"), [
      { k: "format", type: "select", label: t("Format"), choices: Object.entries(FORMATS).map(([v, f]) => ({ v, l: f.label })) },
      { k: "flipped", type: "check", label: t("Vue côté Noirs") },
    ]],
    [t("Rythme"), [
      { k: "mode", type: "select", label: t("Mode"), choices: [{ v: "all", l: t("Toute la partie") }, { v: "key", l: t("Moments clés (accéléré ailleurs)") }] },
      { k: "secondsPerMove", type: "range", label: t("Secondes par coup"), min: 0.3, max: 3, step: 0.1 },
      { k: "slowOnKey", type: "check", label: t("Ralentir sur les coups clés") },
      { k: "animate", type: "check", label: t("Glissement des pièces") },
      { k: "sound", type: "check", label: t("Sons des coups (export)") },
      { k: "fromPly", type: "select", label: t("À partir du coup"), choices: moveOpts },
      { k: "toPly", type: "select", label: t("Jusqu'au coup"), choices: moveOpts.map((m) => ({ v: m.v + 1, l: m.l })), value: opts.toPly ?? n },
    ]],
    [t("Évaluation"), [
      { k: "evalBar", type: "select", label: t("Barre d'évaluation"), choices: [{ v: "left", l: t("À gauche") }, { v: "right", l: t("À droite") }, { v: "none", l: t("Masquée") }] },
      { k: "evalNumbers", type: "check", label: t("Chiffres sur la barre") },
      { k: "graph", type: "check", label: t("Graphique d'évaluation") },
      { k: "badges", type: "check", label: t("Pastilles de catégorie") },
      { k: "badgesKeyOnly", type: "check", label: t("… seulement sur les coups clés") },
      { k: "arrow", type: "check", label: t("Flèche du meilleur coup (erreurs)") },
    ]],
    [t("Textes"), [
      { k: "banners", type: "check", label: t("Bandeaux joueurs + pendules") },
      { k: "caption", type: "check", label: t("Légende du coup") },
      { k: "captionCategory", type: "check", label: t("… avec la catégorie") },
      { k: "captionDetail", type: "check", label: t("… avec l'explication") },
      { k: "intro", type: "check", label: t("Carte titre d'introduction") },
      { k: "title", type: "text", label: t("Titre"), placeholder: t("Analyse de partie") },
      { k: "outro", type: "check", label: t("Carte de fin (résultat, précision)") },
      { k: "watermark", type: "text", label: t("Filigrane"), placeholder: t("(aucun)") },
    ]],
  ];

  const field = (f) => {
    const id = "v-" + f.k;
    const val = f.value ?? opts[f.k];
    const set = (v) => {
      opts = { ...opts, [f.k]: v };
      save();
      render();
    };
    if (f.type === "check") return h("label", { class: "check" }, h("input", { type: "checkbox", id, checked: Boolean(val), onChange: (e) => set(e.target.checked) }), f.label);
    if (f.type === "select") return h("label", { class: "field" }, h("span", {}, f.label),
      h("select", { class: "input", id, onChange: (e) => set(isNaN(+e.target.value) ? e.target.value : +e.target.value) },
        f.choices.map((c) => h("option", { value: c.v, selected: String(c.v) === String(val) }, c.l))));
    if (f.type === "range") return h("label", { class: "field" }, h("span", {}, t("{label} :", { label: f.label }), " ", h("b", { class: "num" }, Number(val).toFixed(1))),
      h("input", { type: "range", id, min: f.min, max: f.max, step: f.step, value: val, onChange: (e) => set(+e.target.value) }));
    return h("label", { class: "field" }, h("span", {}, f.label),
      h("input", { class: "input", id, value: val ?? "", maxlength: 60, placeholder: f.placeholder, onChange: (e) => set(e.target.value) }));
  };

  return h("aside", { class: "card video-settings" },
    groups.map(([title, fields]) => h("fieldset", {}, h("legend", {}, title), fields.map(field))),
  );
}

async function doExport() {
  if (exportCtl) return exportCtl.abort();
  const fmt = FORMATS[opts.format];
  const bar = $("#export-bar"), fill = $(".progress-fill", bar), btn = $("#export-go"), out = $("#export-out");
  exportCtl = new AbortController();
  bar.hidden = false;
  btn.textContent = t("Annuler l'export");
  mount(out);
  stop();
  try {
    const { blob, ext } = await recordVideo(
      { ...scene, timeline: buildTimeline(scene.game, scene.analysis, opts), options: opts },
      { width: fmt.w, height: fmt.h, sound: opts.sound, signal: exportCtl.signal, preview: $(".video-canvas"), onProgress: (r) => (fill.style.width = `${r * 100}%`) },
    );
    // Un seul résultat à la fois : on libère l'ancien fichier en mémoire et on retire l'ancien lecteur.
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    $(".video-result")?.remove();
    const url = (lastUrl = URL.createObjectURL(blob));
    const name = `analyse-${(scene.game.headers.White || t("blancs")).replace(/\W+/g, "_")}-${(scene.game.headers.Black || t("noirs")).replace(/\W+/g, "_")}.${ext}`;
    mount(out,
      h("a", { class: "btn btn-ghost", href: url, download: name }, t("⤓ Télécharger ({taille} Mo)", { taille: (blob.size / 1e6).toFixed(1) })),
    );
    $(".video-stage").append(h("video", { class: "video-result", src: url, controls: true, playsinline: true }));
    toast(t("Vidéo prête !"));
  } catch (e) {
    toast(e.name === "AbortError" ? t("Export annulé.") : e.message || t("L'export a échoué."), { kind: e.name === "AbortError" ? "info" : "error" });
  } finally {
    exportCtl = null;
    btn.textContent = t("🎬 Générer la vidéo");
    bar.hidden = true;
  }
}
