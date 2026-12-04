/**
 * Lien de partage SANS SERVEUR.
 * Le PGN est compressé (deflate) puis encodé en base64url, et placé APRÈS
 * le « # » de l'URL : cette partie n'est jamais envoyée à un serveur.
 * Celui qui ouvre le lien recalcule l'analyse chez lui.
 */

import { t } from "../i18n/index.js";

const PREFIX = "#/p/";

function toB64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(str) {
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

export async function makeShareUrl(pgn) {
  // On retire les horloges et commentaires pour raccourcir le lien.
  const compact = pgn
    .replace(/\{[^{}]*\}/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
  const packed = await pipe(new TextEncoder().encode(compact), new CompressionStream("deflate-raw"));
  return location.origin + location.pathname + PREFIX + toB64url(packed);
}

/** Limites anti « bombe de décompression » : un lien minuscule ne doit pas produire des mégaoctets. */
const MAX_LINK_CHARS = 20_000;     // ~15 Ko compressés : largement assez pour une partie
const MAX_OUTPUT_BYTES = 200_000;  // une partie PGN sans commentaires fait < 10 Ko

/** Décompresse en flux et ABANDONNE dès que la sortie dépasse la limite. */
async function inflateCapped(bytes, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error(t("Lien de partage trop volumineux."));
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** Si l'URL contient une partie partagée, la renvoie (sinon null). */
export async function readSharedPgn(hash = location.hash) {
  if (!hash.startsWith(PREFIX)) return null;
  const payload = hash.slice(PREFIX.length);
  if (payload.length > MAX_LINK_CHARS || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  try {
    const raw = await inflateCapped(fromB64url(payload), MAX_OUTPUT_BYTES);
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    return null;
  }
}
