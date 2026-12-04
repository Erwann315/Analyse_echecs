/**
 * Traduction : français (langue d'origine), anglais, espagnol.
 *
 * Le TEXTE FRANÇAIS sert de clé : t("Analyser") renvoie « Analyze » en anglais, et le français tel quel.
 * Un texte sans traduction reste en français (jamais de trou). Le dictionnaire est chargé AVANT le reste
 * de l'application (await de haut niveau), donc t() marche partout, même dans les constantes des modules.
 * Changer de langue recharge la page : tout est donc écrit dans la langue choisie, sans état à mettre à jour.
 *
 * Règles pour les textes :
 *  - t("…") reçoit un texte littéral (guillemets ou accents graves SANS ${…}), jamais une variable ;
 *  - les valeurs variables s'écrivent {nom} dans le texte : t("Position {i} / {n}", { i, n }) ;
 *  - des phrases entières, jamais des morceaux collés (la grammaire change d'une langue à l'autre) ;
 *  - pas de pluriel automatique : une clé pour le singulier, une pour le pluriel.
 */
import { readJson, isObj } from "../utils/validate.js";

export const LANGS = { fr: "Français", en: "English", es: "Español" };
const LOCALES = { fr: "fr-FR", en: "en-GB", es: "es-ES" };

/** Langue choisie, sinon celle du navigateur (fr, en ou es), sinon l'anglais. */
function pickLang() {
  const saved = readJson("analyse:settings", {});
  const chosen = isObj(saved) ? saved.lang : null;
  if (typeof chosen === "string" && Object.hasOwn(LANGS, chosen)) return chosen;
  for (const l of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const code = String(l).slice(0, 2).toLowerCase();
    if (Object.hasOwn(LANGS, code)) return code;
  }
  return "en";
}

export const lang = pickLang();
export const locale = LOCALES[lang];

const LOADERS = { en: () => import("./en.js"), es: () => import("./es.js") };
const dict = lang === "fr" ? {} : (await LOADERS[lang]()).default;

/** Texte français → texte dans la langue courante ; {nom} est remplacé par vars.nom. */
export function t(source, vars) {
  // « Rapide‖cadence » : le suffixe après ‖ distingue deux sens du même mot français ; il n'est jamais affiché.
  const text = Object.hasOwn(dict, source) ? dict[source] : source.split("‖")[0];
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m)) : text;
}

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "NOSCRIPT"]);
const ATTRS = ["placeholder", "title", "aria-label", "alt"];

/** Espaces et retours à la ligne du HTML ramenés à un seul espace : c'est la forme de la clé. */
const normalize = (s) => s.trim().replace(/\s+/g, " ");

/**
 * Textes et attributs d'une page HTML à traduire : [{ key, node?, el?, attr? }].
 * Utilisé pour traduire la page ET par les tests (aucun texte du HTML ne doit échapper à la traduction).
 */
export function domTexts(root) {
  const found = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode()); ) {
    const parent = node.parentElement;
    const key = normalize(node.nodeValue);
    if (!key || !parent || SKIP_TAGS.has(parent.tagName) || parent.closest("[data-no-i18n]")) continue;
    found.push({ key, node });
  }
  for (const el of root.querySelectorAll(ATTRS.map((a) => `[${a}]`).join(","))) {
    if (el.closest("[data-no-i18n]")) continue;
    for (const attr of ATTRS) {
      const key = normalize(el.getAttribute(attr) ?? "");
      if (key) found.push({ key, el, attr });
    }
  }
  return found;
}

/** Traduit le HTML statique de la page (le contenu créé par le code appelle t() directement). */
export function translatePage(root = document.body) {
  document.documentElement.lang = lang;
  if (lang === "fr") return;
  for (const { key, node, el, attr } of domTexts(root)) {
    if (!Object.hasOwn(dict, key)) continue;
    if (node) node.nodeValue = node.nodeValue.replace(/\S[\s\S]*\S|\S/, dict[key]); // garde les espaces autour
    else el.setAttribute(attr, dict[key]);
  }
  document.title = t(document.title);
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.content = t(meta.content);
}
