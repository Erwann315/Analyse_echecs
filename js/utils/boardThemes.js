/**
 * Couleurs de l'échiquier choisies par l'utilisateur.
 *
 * Elles remplacent les variables CSS --sq-light / --sq-dark du style actif :
 * l'échiquier de l'analyse (SVG), la vidéo (Canvas) et le héros 3D les lisent
 * toutes les trois, donc un seul réglage change partout.
 *
 * Sécurité : une couleur n'est appliquée que si c'est un code #RRGGBB exact
 * (jamais une chaîne libre injectée dans le CSS).
 */

/** « style » = couleurs propres au style de design choisi (aucun remplacement). */
import { t } from "../i18n/index.js";

export const BOARD_THEMES = [
  { id: "style", label: t("Selon le style") },
  { id: "classique", label: t("Classique"), light: "#F0D9B5", dark: "#B58863" },
  { id: "vert", label: t("Tournoi"), light: "#EEEED2", dark: "#769656" },
  { id: "bleu", label: t("Glace"), light: "#DEE3E6", dark: "#8CA2AD" },
  { id: "marine", label: t("Marine"), light: "#D6DCE8", dark: "#4A5F8A" },
  { id: "rose", label: t("Rose"), light: "#F6E3E8", dark: "#C57B8E" },
  { id: "ardoise", label: t("Ardoise"), light: "#E0E0E0", dark: "#6F7A87" },
  { id: "ebene", label: t("Ébène & ivoire"), light: "#EDE6D6", dark: "#3A3A3A" },
  { id: "custom", label: t("Personnalisé") },
];

export const HEX = /^#[0-9a-fA-F]{6}$/;
export const BOARD_IDS = BOARD_THEMES.map((t) => t.id);

/** Couleurs {light, dark} à appliquer, ou null pour garder celles du style. */
export function boardColors({ board, boardLight, boardDark }) {
  if (board === "custom") return HEX.test(boardLight) && HEX.test(boardDark) ? { light: boardLight, dark: boardDark } : null;
  const t = BOARD_THEMES.find((x) => x.id === board);
  return t?.light ? { light: t.light, dark: t.dark } : null;
}

/** Applique (ou retire) les couleurs sur <html>. */
export function applyBoardColors(settings) {
  const root = document.documentElement.style;
  const c = boardColors(settings);
  if (!c) {
    root.removeProperty("--sq-light");
    root.removeProperty("--sq-dark");
    return;
  }
  root.setProperty("--sq-light", c.light);
  root.setProperty("--sq-dark", c.dark);
}
