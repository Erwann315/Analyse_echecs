/**
 * Timeline du montage : découpe la vidéo en segments (intro, un segment
 * par demi-coup, outro) et répond à « que montrer à l'instant t ? ».
 * Fonction pure : la même timeline sert à l'aperçu ET à l'export.
 */

export const KEY_CATEGORIES = new Set(["brilliant", "great", "mistake", "blunder"]);

/**
 * @param {import("../core/game.js").GameRecord} game
 * @param {import("../core/analyzer.js").Analysis|null} analysis
 * @param {Object} o  options du montage
 */
export function buildTimeline(game, analysis, o) {
  const segs = [];
  let t = 0;
  const push = (kind, dur, extra = {}) => {
    segs.push({ kind, start: t, dur, ...extra });
    t += dur;
  };

  if (o.intro) push("intro", 2.6);
  const first = Math.max(0, Math.min(o.fromPly ?? 0, game.plies.length - 1));
  const last = Math.min(game.plies.length, o.toPly ?? game.plies.length);
  for (let i = first; i < last; i++) {
    const cat = analysis?.plies[i]?.category;
    const isKey = cat && KEY_CATEGORIES.has(cat);
    let dur = o.secondsPerMove;
    if (o.mode === "key") dur = isKey ? Math.max(2.2, o.secondsPerMove * 2.5) : 0.28;
    else if (isKey && o.slowOnKey) dur *= 2.4;
    push("move", dur, { ply: i, isKey });
  }
  push("hold", 1.4, { ply: last - 1 });
  if (o.outro) push("outro", 3.2);
  return { segs, duration: t };
}

/** Segment actif à l'instant t, avec sa progression 0→1. */
export function frameAt(tl, t) {
  const time = Math.max(0, Math.min(t, tl.duration - 1e-6));
  let lo = 0, hi = tl.segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tl.segs[mid].start <= time) lo = mid;
    else hi = mid - 1;
  }
  const seg = tl.segs[lo];
  return { seg, progress: seg.dur ? (time - seg.start) / seg.dur : 1, time };
}
