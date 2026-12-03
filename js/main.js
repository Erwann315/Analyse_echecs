/**
 * Point d'entrée : relie le store, les vues, le moteur et le routeur.
 *
 *  URL (#/accueil, #/analyse…) ──► store.route ──► écran visible
 *  Import d'une partie ──► store.game ──► analyzeGame() ──► store.analysis
 *  Pseudo Chess.com/Lichess ──► store.profile ──► écran Profil, Coach multi-parties
 */
import { $, $$, h, toast, prefersReducedMotion } from "./utils/dom.js";
import { BOARD_THEMES, applyBoardColors } from "./utils/boardThemes.js";
import { store } from "./state/store.js";
import { parseGame } from "./core/game.js";
import { analyzeGame } from "./core/analyzer.js";
import { initHome, renderRecent } from "./ui/home.js";
import { initAnalysis } from "./ui/analysis.js";
import { initStats } from "./ui/stats.js";
import { initCoach } from "./ui/coach.js";
import { initProfile } from "./ui/profile.js";
import { initTraining } from "./ui/training.js";
import { initVideo } from "./ui/video.js";
import { initChallenge } from "./ui/challenge.js";
import { addToHistory } from "./utils/history.js";
import { makeShareUrl, readSharedPgn } from "./utils/share.js";
import { loadStyleFonts } from "./utils/fonts.js";
import { wipeAllData } from "./utils/storage.js";

const ROUTES = ["accueil", "analyse", "stats", "coach", "profil", "entrainement", "video", "defi", "apropos", "confidentialite"];
let currentJob = null;

/* ─────────────── Routeur (hash) ─────────────── */
async function applyRoute() {
  const shared = await readSharedPgn();
  if (shared) {
    // Un lien ne doit jamais lancer un calcul ni écrire dans votre historique sans votre accord.
    history.replaceState(null, "", "#/accueil");
    if (confirm("Ce lien contient une partie d'échecs. L'analyser sur votre appareil ?")) return loadGame(shared, "pgn");
  }
  const route = location.hash.replace(/^#\/?/, "") || "accueil";
  store.set({ route: ROUTES.includes(route) ? route : "accueil" });
}

function showRoute({ route }) {
  for (const sec of $$("[data-screen]")) sec.hidden = sec.dataset.screen !== route;
  for (const a of $$(".nav a")) {
    if (a.dataset.route === route) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  // Toujours en haut à l'arrivée sur un écran. Sinon l'analyse s'ouvrait avec le défilement de l'accueil
  // (là où était le bouton « Analyser ») et le plateau restait hors de l'écran.
  window.scrollTo({ top: 0 });
  document.dispatchEvent(new CustomEvent("analyse:route", { detail: route }));
}

/* ─────────────── Thème & réglages ─────────────── */
function applySettings({ settings }) {
  const root = document.documentElement;
  root.dataset.style = settings.style;
  loadStyleFonts(settings.style);
  applyBoardColors(settings);
  root.dataset.theme = settings.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  const btn = $("#theme-toggle");
  const dark = root.dataset.theme === "dark";
  btn.setAttribute("aria-pressed", String(dark));
  btn.setAttribute("aria-label", dark ? "Thème sombre activé" : "Thème clair activé");
}

function initSettings() {
  const dialog = $("#settings");
  const form = $("form", dialog);
  // Choix de couleurs de l'échiquier : une pastille (mini damier) par thème.
  $("#board-picker").append(...BOARD_THEMES.map((t) =>
    h("label", { class: "board-swatch", title: t.label },
      h("input", { type: "radio", name: "board", value: t.id }),
      h("span", { class: "bs-prev", dataset: { kind: t.id }, style: t.light ? { "--l": t.light, "--d": t.dark } : {} }, h("i"), h("i"), h("i"), h("i")),
      h("small", {}, t.label),
    ),
  ));
  const showCustom = (board) => ($("#board-custom").hidden = board !== "custom");

  $("#settings-open").addEventListener("click", () => {
    const s = store.get().settings;
    // form.elements[...] : `form.style` désignerait le style CSS du formulaire, pas le champ.
    form.elements.style.value = s.style;
    form.elements.depth.value = s.depth;
    form.elements.notify.checked = Boolean(s.notify);
    form.elements.board.value = s.board;
    form.elements.boardLight.value = s.boardLight;
    form.elements.boardDark.value = s.boardDark;
    showCustom(s.board);
    dialog.showModal();
  });
  form.addEventListener("change", async (e) => {
    const { name } = e.target;
    if (["style", "depth", "board", "boardLight", "boardDark"].includes(name)) store.setSetting(name, e.target.value);
    if (name === "board") showCustom(e.target.value);
    if (name === "notify") {
      let on = e.target.checked;
      if (on && "Notification" in window && Notification.permission !== "granted") {
        on = (await Notification.requestPermission()) === "granted";
        e.target.checked = on;
      }
      store.setSetting("notify", on);
    }
  });
  $("#wipe-data").addEventListener("click", async () => {
    if (!confirm("Effacer l'historique, le paquet d'entraînement, le cache d'analyses et les réglages de cet appareil ? Cette action est définitive.")) return;
    await wipeAllData();
    location.reload();
  });
  $("#theme-toggle").addEventListener("click", () => {
    const now = document.documentElement.dataset.theme;
    store.setSetting("theme", now === "dark" ? "light" : "dark");
  });
}

/* ─────────────── Statut du moteur ─────────────── */
function setEngine(busy, label) {
  store.set({ engine: { busy, label } });
  const el = $("#engine-status");
  el.dataset.busy = String(busy);
  el.textContent = `Moteur : ${label}`;
}
document.addEventListener("analyse:engine", (e) => setEngine(e.detail.busy, e.detail.label));

/* ─────────────── Charger + analyser une partie ─────────────── */
async function loadGame(pgn, source, pov) {
  let game;
  try {
    game = parseGame(pgn, source);
  } catch (e) {
    return toast(e.message, { kind: "error" });
  }
  currentJob?.abort();
  store.set({ game, analysis: null, ply: 0, flipped: pov === "b", pov: pov || "w" });
  if (location.hash !== "#/analyse") location.hash = "#/analyse";
  store.set({ route: "analyse" });
  await runAnalysis(game);
}

async function runAnalysis(game) {
  const job = (currentJob = new AbortController());
  const overlay = $("#progress");
  const fill = $(".progress-fill", overlay);
  const detail = $(".progress-detail", overlay);
  overlay.hidden = false;
  fill.style.width = "0%";
  setEngine(true, "analyse…");

  try {
    const analysis = await analyzeGame(game, {
      depthKey: store.get().settings.depth,
      signal: job.signal,
      onProgress: (done, total, info) => {
        fill.style.width = `${(done / total) * 100}%`;
        detail.textContent = info;
      },
    });
    if (job.signal.aborted || store.get().game?.id !== game.id) return;
    store.set({ analysis });
    setEngine(false, "prêt");
    addToHistory(game, analysis, store.get().pov);
    renderRecent(loadGame);
    notifyDone(game, analysis);
  } catch (e) {
    if (currentJob !== job) return; // une analyse plus récente a pris le relais : ne pas écraser son statut
    if (e.name === "AbortError") {
      setEngine(false, "annulé");
    } else {
      console.error(e);
      setEngine(false, "erreur");
      toast(e.message || "L'analyse a échoué.", { kind: "error" });
    }
  } finally {
    if (currentJob === job) {
      overlay.hidden = true;
      currentJob = null;
    }
  }
}

function notifyDone(game, analysis) {
  const w = analysis.accuracy.w?.toFixed(1) ?? "–";
  const b = analysis.accuracy.b?.toFixed(1) ?? "–";
  const text = `${game.headers.White || "Blancs"} ${w} % · ${game.headers.Black || "Noirs"} ${b} %`;
  toast(`Analyse terminée — ${text}`);
  if (document.hidden && store.get().settings.notify && "Notification" in window && Notification.permission === "granted") {
    new Notification("Analysé : analyse terminée", { body: "Votre partie est prête à être relue.", icon: "assets/favicon.svg" }); // sans noms : visible écran verrouillé
  }
}

/* ─────────────── Partage ─────────────── */
async function share() {
  const { game } = store.get();
  if (!game) return;
  try {
    const url = await makeShareUrl(game.pgn);
    await navigator.clipboard.writeText(url);
    toast("Lien copié ! La partie est contenue dans le lien : aucun serveur ne la stocke.");
  } catch {
    toast("Impossible de copier le lien.", { kind: "error" });
  }
}

/* ─────────────── Application installable (PWA) ─────────────── */
function initPwa() {
  // Sur localhost, le worker n'est enregistré qu'avec « ?sw » : le serveur de développement ne met rien en cache.
  const dev = location.hostname === "localhost" && !new URLSearchParams(location.search).has("sw");
  if ("serviceWorker" in navigator && !dev) navigator.serviceWorker.register("sw.js").catch(() => {});

  let offer = null; // l'invitation d'installation proposée par le navigateur
  const button = $("#install-btn");
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    offer = e;
    button.hidden = false;
  });
  button.addEventListener("click", async () => {
    await offer?.prompt();
    offer = null;
    button.hidden = true;
  });
  window.addEventListener("appinstalled", () => (button.hidden = true));
}

/* ─────────────── Héros 3D (chargé à la demande) ─────────────── */
function initHero() {
  const host = $(".home-hero");
  const canvas = $("#hero-canvas");
  const start = () =>
    import("./three/hero.js")
      .then((m) => m.startHero(canvas, { reducedMotion: prefersReducedMotion() }))
      .then((ok) => ok && host.classList.add("is-ready"))
      .catch((e) => console.warn("Héros 3D indisponible :", e));
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
  idle(start, { timeout: 1500 });
}

/* ─────────────── Démarrage ─────────────── */
store.on((state, changed) => {
  if (changed.includes("route")) showRoute(state);
  if (changed.includes("settings")) applySettings(state);
});

/**
 * Démarre un module en l'ISOLANT : s'il plante (donnée corrompue, navigateur
 * exotique…), on le signale mais les autres écrans démarrent quand même.
 * Sans cela, une seule erreur au démarrage rendait toute l'app inutilisable.
 */
function safeInit(name, fn) {
  try {
    fn();
  } catch (e) {
    console.error(`Initialisation de « ${name} » impossible :`, e);
    toast(`Le module « ${name} » n'a pas pu démarrer. Le reste de l'application fonctionne.`, { kind: "error", ms: 8000 });
  }
}

safeInit("réglages", initSettings);
safeInit("accueil", () => initHome(loadGame, (user, platform, games) => store.set({ profile: { user, platform, games, analyzed: [] } })));
safeInit("analyse", initAnalysis);
safeInit("statistiques", initStats);
safeInit("coach", () => initCoach({
  onOpenEvidence: (e, item) => {
    // Un SEUL store.set : si on changeait la partie puis le coup en deux temps,
    // la vue Analyse se redessinerait entre-temps avec l'ancien `ply`, qui peut
    // dépasser la longueur de la nouvelle partie (plantage).
    const patch = { ply: e.ply + 1 };
    if (e.gameIndex >= 0 && store.get().game !== item.game) {
      currentJob?.abort(); // l'analyse de l'ancienne partie n'a plus d'objet
      Object.assign(patch, { game: item.game, analysis: item.analysis, pov: item.stats.color, flipped: item.stats.color === "b" });
    }
    store.set(patch);
    location.hash = "#/analyse";
  },
}));
safeInit("profil", () => initProfile({ openGame: loadGame }));
safeInit("entraînement", initTraining);
safeInit("vidéo", initVideo);
safeInit("défi", initChallenge);
safeInit("application installable", initPwa);
$("#analysis-cancel").addEventListener("click", () => currentJob?.abort());
$("#share-btn").addEventListener("click", share);
window.addEventListener("hashchange", applyRoute);
applyRoute().then(() => showRoute(store.get()));
applySettings(store.get()); // polices, thème et couleurs d'échiquier mémorisés
initHero();
