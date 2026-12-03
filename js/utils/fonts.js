/**
 * Polices : hébergées DANS le projet (dossier fonts/), donc aucune requête vers Google :
 * l'adresse IP des visiteurs n'est partagée avec personne.
 *
 * Seules les polices du style actif sont chargées. Celles d'« Ardoise & Laiton » sont déjà
 * demandées par index.html ; les autres styles ajoutent leur feuille de polices quand on les choisit.
 * Licence des polices : SIL Open Font License (voir CREDITS.md).
 */
export const STYLES = ["laiton", "aurore", "papier", "bordeaux", "ocean"];

export function loadStyleFonts(style) {
  if (style === "laiton" || !STYLES.includes(style) || document.querySelector(`link[data-fonts="${style}"]`)) return;
  const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: new URL(`../../fonts/${style}.css`, import.meta.url).href });
  link.dataset.fonts = style;
  document.head.append(link);
}
