/**
 * Petits utilitaires DOM.
 *
 * SÉCURITÉ : `h()` n'utilise JAMAIS innerHTML. Tout texte passe par
 * textContent / createTextNode : un PGN piégé (ex. [White "<img onerror=…>"])
 * s'affiche comme du texte, il ne peut pas s'exécuter.
 */
import { t, locale } from "../i18n/index.js";

/** Liens autorisés : ancres internes, fichiers de notre propre site, blob: (téléchargements locaux) et https:. */
function isSafeUrl(v) {
  if (v.startsWith("#")) return true;
  try {
    const u = new URL(v, location.href);
    return u.origin === location.origin || ["https:", "blob:"].includes(u.protocol);
  } catch {
    return false;
  }
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Crée un élément HTML.
 * @param {string} tag
 * @param {Record<string, any>} [props]  attributs, `class`, `dataset`, `on*` (listeners), `text`
 * @param {...(Node|string|number|null|undefined|false)} children
 */
export function h(tag, props = {}, ...children) {
  return build(document.createElement(tag), props, children);
}

/** Même chose pour un élément SVG. */
export function s(tag, props = {}, ...children) {
  return build(document.createElementNS(SVG_NS, tag), props, children);
}

function build(el, props, children) {
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === "class") el.setAttribute("class", value);
    else if (key === "text") el.textContent = String(value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key === "style" && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) el.style.setProperty(k, String(v));
    } else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key.startsWith("on")) {
      throw new TypeError(`h() : « ${key} » doit être une fonction`); // jamais d'attribut on* en texte
    } else if ((key === "href" || key === "src") && !isSafeUrl(String(value))) {
      throw new TypeError(`h() : URL refusée pour « ${key} »`); // bloque javascript:, data:, etc.
    } else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** Raccourcis de sélection. */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Vide un nœud et y place de nouveaux enfants. */
export function mount(parent, ...children) {
  parent.replaceChildren(...children.flat().filter(Boolean));
}

/** Notification visuelle éphémère (toast). */
export function toast(message, { kind = "info", ms = 4200 } = {}) {
  const host = document.getElementById("toasts");
  if (!host) return;
  const el = h("div", { class: "toast", role: kind === "error" ? "alert" : "status", dataset: { kind } }, message);
  host.append(el);
  setTimeout(() => {
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 300);
  }, ms);
}

/** Date lisible, ou « date inconnue » si la date manque ou est absurde. */
export function formatDate(d, opts = { day: "numeric", month: "short", year: "numeric" }) {
  return d instanceof Date && d.getTime() > 0 ? d.toLocaleDateString(locale, opts) : t("date inconnue");
}

/** true si l'utilisateur préfère moins d'animations. */
export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
