/**
 * Vue Accueil : import d'une partie (PGN collé/fichier, Chess.com, Lichess).
 */
import { $, $$, h, mount, toast, formatDate } from "../utils/dom.js";
import { parseMany, SAMPLE_PGN, MAX_PGN_BYTES } from "../core/game.js";
import { fetchChessComGames } from "../import/chesscom.js";
import { fetchLichessGames } from "../import/lichess.js";
import { loadHistory } from "../utils/history.js";
import { lookup } from "../utils/validate.js";
import { TIME_CLASS_FR } from "../stats/profileStats.js";
import { resultFor } from "../stats/gameStats.js";
import { t } from "../i18n/index.js";

/**
 * @param {(pgn: string, source: string, pov?: "w"|"b") => void} onGame   partie choisie
 * @param {(user: string, platform: string, games: any[]) => void} onProfile  parties d'un joueur chargées
 */
export function initHome(onGame, onProfile) {
  initTabs();

  const input = $("#pgn-input");
  const file = $("#pgn-file");
  const zone = $("#dropzone");

  $("#pgn-sample").addEventListener("click", () => {
    input.value = SAMPLE_PGN;
    input.focus();
  });
  $("#pgn-browse").addEventListener("click", () => file.click());
  file.addEventListener("change", () => file.files[0] && readFile(file.files[0]));

  // Glisser-déposer
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("is-over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("is-over");
    const f = e.dataTransfer?.files?.[0];
    if (f) readFile(f);
  });

  async function readFile(f) {
    if (f.size > MAX_PGN_BYTES) return toast(t("Fichier trop volumineux (max 2 Mo)."), { kind: "error" });
    input.value = await f.text();
  }

  $("#pgn-analyse").addEventListener("click", () => {
    const text = input.value.trim();
    if (!text) return toast(t("Collez d'abord une partie au format PGN."), { kind: "error" });
    const { games, errors, total } = parseMany(text);
    if (!games.length) return toast(errors[0] || t("PGN illisible."), { kind: "error" });
    if (total > 1) toast(t("{total} parties trouvées : analyse de la première lisible.", { total }));
    onGame(games[0].pgn, "pgn");
  });

  bindRemote("#chesscom-form", "#chesscom-games", fetchChessComGames, "chesscom", onGame, onProfile);
  bindRemote("#lichess-form", "#lichess-games", fetchLichessGames, "lichess", onGame, onProfile);
  renderRecent(onGame);
}

/** Parties récentes (historique local). */
export function renderRecent(onGame) {
  const list = loadHistory();
  $("#recent").hidden = !list.length;
  mount($("#recent-list"), list.map((x) =>
    h("li", {}, h("button", { class: "game-item", type: "button", onClick: () => onGame(x.pgn, x.source, x.pov) },
      // Partie non terminée (« * ») : pas de couleur de résultat.
      h("span", { class: "res", dataset: { r: resultFor(x.result, x.pov || "w") ?? "" } }),
      h("span", {}, h("span", { class: "players" }, `${x.white} – ${x.black}`), h("br"),
        h("span", { class: "meta" }, t("{resultat} · précision {w} / {b} %", { resultat: x.result, w: x.accW?.toFixed(0) ?? "–", b: x.accB?.toFixed(0) ?? "–" }))),
      h("span", { class: "meta" }, t("Rouvrir")),
    )),
  ));
}

/** Onglets accessibles (flèches gauche/droite, aria-selected). */
function initTabs() {
  const tabs = $$('.tabs [role="tab"]');
  const select = (tab) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    }
    tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") select(tabs[(i + 1) % tabs.length]);
      if (e.key === "ArrowLeft") select(tabs[(i - 1 + tabs.length) % tabs.length]);
    });
  });
}

function bindRemote(formSel, listSel, fetcher, source, onGame, onProfile) {
  const form = $(formSel);
  const list = $(listSel);
  let controller = null;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = new FormData(form).get("user");
    controller?.abort();
    const mine = (controller = new AbortController());
    const btn = form.querySelector("button");
    btn.disabled = true;
    mount(list, h("li", { class: "hint" }, t("Chargement des parties…")));
    try {
      const games = await fetcher(String(user), { signal: mine.signal });
      if (!games.length) return mount(list, h("li", { class: "hint" }, t("Aucune partie publique trouvée.")));
      onProfile(String(user).trim(), source, games);
      mount(list,
        h("li", {}, h("a", { class: "btn btn-ghost profile-link", href: "#/profil" }, t("📊 Voir le profil complet ({n} parties)", { n: games.length }))),
        games.slice(0, 15).map((g) => gameItem(g, () => onGame(g.pgn, source, g.color))),
      );
    } catch (err) {
      if (err.name === "AbortError") return;
      mount(list);
      toast(err.message || t("Erreur réseau."), { kind: "error" });
    } finally {
      if (controller === mine) btn.disabled = false; // seulement si aucune requête plus récente n'a pris le relais
    }
  });
}

function gameItem(g, onClick) {
  const date = formatDate(g.date);
  const elo = (v) => (v ? ` (${v})` : "");
  return h("li", {},
    h("button", { class: "game-item", type: "button", onClick },
      h("span", { class: "res", dataset: { r: g.result }, title: { win: t("Victoire"), loss: t("Défaite"), draw: t("Nulle") }[g.result] }),
      h("span", {},
        h("span", { class: "players" }, `${g.white}${elo(g.whiteElo)} – ${g.black}${elo(g.blackElo)}`),
        h("br"),
        h("span", { class: "meta" }, `${lookup(TIME_CLASS_FR, g.timeClass)} · ${date}`),
      ),
      h("span", { class: "meta" }, t("Analyser")),
    ),
  );
}
