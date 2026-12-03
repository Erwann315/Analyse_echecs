/**
 * Validation des données STOCKÉES (localStorage).
 *
 * Règle de sécurité : tout ce qui est relu depuis le stockage est traité
 * comme NON FIABLE. Une extension, un autre script ou une ancienne version
 * de l'app peut y avoir écrit n'importe quoi. Une donnée invalide est
 * ignorée ou remplacée par une valeur par défaut, jamais utilisée telle
 * quelle : l'application ne doit jamais planter à cause de son stockage.
 */

/** Lit et parse une clé JSON, sans jamais lever d'erreur. */
export function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null || raw.length > 2_000_000) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Chaîne bornée (ou valeur par défaut). */
export const str = (v, max, def = "") => (typeof v === "string" && v.length <= max ? v : def);

/** Nombre fini borné (ou valeur par défaut). */
export const num = (v, min, max, def) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : def);

/** Libellé d'une table de traduction ; une clé inconnue (ou « constructor ») est renvoyée telle quelle. */
export const lookup = (table, key) => (Object.hasOwn(table, key) ? table[key] : String(key));

/** Valeur choisie dans une liste fermée (ou valeur par défaut). */
export const oneOf = (v, allowed, def) => (allowed.includes(v) ? v : def);

export const bool = (v, def) => (typeof v === "boolean" ? v : def);

/** Coup UCI : e2e4, e7e8q. */
export const isUci = (v) => typeof v === "string" && /^[a-h][1-8][a-h][1-8][nbrq]?$/.test(v);

/** Forme générale d'une FEN (la validation complète est faite par chess.js à l'usage). */
export const looksLikeFen = (v) => typeof v === "string" && v.length <= 100 && /^[pnbrqkPNBRQK1-8/]+ [wb] [KQkq-]+ [a-h1-8-]+ \d+ \d+$/.test(v);

/**
 * Nettoie un objet d'après des valeurs par défaut : chaque clé garde le TYPE
 * de sa valeur par défaut ; les clés inconnues sont ignorées.
 */
export function sanitizeLike(input, defaults, rules = {}) {
  const src = isObj(input) ? input : {};
  const out = {};
  for (const [k, def] of Object.entries(defaults)) {
    const v = src[k];
    if (rules[k]) out[k] = rules[k](v, def);
    else if (typeof def === "boolean") out[k] = bool(v, def);
    else if (typeof def === "string") out[k] = str(v, 200, def);
    else if (typeof def === "number") out[k] = num(v, -1e6, 1e6, def);
    else out[k] = def;
  }
  return out;
}
