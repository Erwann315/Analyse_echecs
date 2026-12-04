/**
 * Export d'un PGN ANNOTÉ, lisible par tous les logiciels d'échecs :
 *  - symboles standards (NAG) : $1 !, $2 ?, $3 !!, $4 ??, $6 ?!
 *  - évaluation au format [%eval …] (compris par Lichess, ChessBase, etc.)
 *  - commentaire : catégorie, meilleur coup, explication tactique
 */
import { CATEGORIES } from "./classify.js";
import { t } from "../i18n/index.js";

function evalTag(ev) {
  if (!ev) return "";
  if (ev.mate === 0) return "";
  if (ev.mate != null) return `[%eval #${ev.mate}]`;
  return `[%eval ${((ev.cp ?? 0) / 100).toFixed(2)}]`;
}

/** Échappe les accolades (interdites dans un commentaire PGN). */
const clean = (text) => String(text).replace(/[{}]/g, "");

/**
 * @param {import("./game.js").GameRecord} game
 * @param {import("./analyzer.js").Analysis} analysis
 */
export function exportAnnotatedPgn(game, analysis) {
  const headers = { ...game.headers, Annotator: "Analysé (Stockfish 19)" };
  if (analysis.opening && !headers.Opening) headers.Opening = analysis.opening.name;
  const head = Object.entries(headers).map(([k, v]) => `[${k} "${clean(v).replace(/"/g, "'")}"]`).join("\n");

  const tokens = [];
  game.plies.forEach((p, i) => {
    const pa = analysis.plies[i];
    if (p.color === "w") tokens.push(`${p.moveNumber}.`);
    else if (i === 0) tokens.push(`${p.moveNumber}...`);
    tokens.push(p.san + (CATEGORIES[pa.category].nag ? ` ${CATEGORIES[pa.category].nag}` : ""));

    const parts = [evalTag(pa.evalAfter)];
    if (["inaccuracy", "mistake", "blunder", "brilliant", "great"].includes(pa.category)) {
      parts.push(CATEGORIES[pa.category].label + ".");
      if (pa.bestSan && pa.bestUci !== p.uci) parts.push(t("Meilleur : {move}.", { move: pa.bestSan }));
      for (const e of pa.explanations || []) parts.push(e.text);
    }
    const comment = parts.filter(Boolean).join(" ");
    if (comment) tokens.push(`{ ${clean(comment)} }`);
    if (p.color === "b" && i + 1 < game.plies.length) tokens.push(`\n`);
  });
  tokens.push(headers.Result || "*");

  const body = tokens.join(" ").replace(/ \n /g, "\n");
  const w = analysis.accuracy.w?.toFixed(1) ?? "–";
  const b = analysis.accuracy.b?.toFixed(1) ?? "–";
  return `${head}\n\n{ ${t("Précision : Blancs {w} %, Noirs {b} %.", { w, b })} }\n${body}\n`;
}

/** Déclenche le téléchargement d'un fichier texte généré localement. */
export function downloadText(filename, text, type = "application/x-chess-pgn") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
