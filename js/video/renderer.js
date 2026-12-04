/**
 * Rendu Canvas 2D d'une image du montage vidéo.
 *
 * Tout est paramétrable : format, position de la barre d'éval, bandeaux,
 * pastilles, flèche, légende, graphique, intro/outro, filigrane.
 * La même fonction dessine l'aperçu à l'écran et chaque image exportée.
 */
import { piecesFromFen, PIECE_URL } from "../render/board.js";
import { CATEGORIES } from "../core/classify.js";
import { formatEval } from "../core/evaluation.js";
import { sanLocal, moveLabel, formatClock } from "../core/game.js";
import { frameAt } from "./timeline.js";
import { t } from "../i18n/index.js";

export const FORMATS = {
  "16:9": { w: 1280, h: 720, label: "16:9 · YouTube" },
  "1:1": { w: 1080, h: 1080, label: "1:1 · Instagram" },
  "9:16": { w: 720, h: 1280, label: "9:16 · Shorts / TikTok / Reels" },
};

const FILES = "abcdefgh";
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const lerp = (a, b, t) => a + (b - a) * t;

/* ───────── Ressources : images des pièces + palette lue dans le CSS ───────── */
const images = {};
export async function loadPieceImages() {
  const jobs = [];
  for (const c of "wb") for (const t of "pnbrqk") {
    const key = c + t;
    if (images[key]) continue;
    const img = new Image();
    img.src = PIECE_URL(c, t);
    images[key] = img;
    jobs.push(img.decode().catch(() => {}));
  }
  await Promise.all(jobs);
}

export function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  const cats = {};
  for (const c of Object.keys(CATEGORIES)) cats[c] = v(`--mv-${c === "great" ? "brilliant" : c}`);
  return {
    bg: v("--bg"), surface: v("--surface"), surface2: v("--surface-2"), text: v("--text"), muted: v("--text-muted"),
    accent: v("--accent"), accent2: v("--accent-2"), light: v("--sq-light"), dark: v("--sq-dark"),
    evalW: v("--eval-white"), evalB: v("--eval-black"), cats,
    display: v("--font-display"), body: v("--font-body"), mono: v("--font-mono"),
  };
}

/* ───────── Mise en page selon le format et les options ───────── */
export function layout(W, H, o) {
  const portrait = H > W * 1.2;
  const square = !portrait && H >= W * 0.9;
  const evalW = o.evalBar === "none" ? 0 : Math.round(Math.min(W, H) * 0.035);
  const gap = Math.round(Math.min(W, H) * 0.02);
  const bannerH = o.banners ? Math.round(Math.min(W, H) * 0.06) : 0;
  const graphH = o.graph ? Math.round(H * (portrait ? 0.08 : 0.11)) : 0;
  const captionH = o.caption ? Math.round(H * (portrait ? 0.1 : 0.1)) : 0;

  let board, side = null;
  if (portrait) {
    const size = Math.round(W * 0.86) - evalW;
    const totalH = bannerH * 2 + size + gap * 2;
    const top = Math.round((H - totalH - captionH - graphH - gap * 2) / 2);
    board = { x: Math.round((W - size - evalW - gap) / 2) + (o.evalBar === "left" ? evalW + gap : 0), y: top + bannerH + gap, size };
  } else if (square) {
    const size = Math.round(Math.min(W * 0.78, H - bannerH * 2 - captionH - graphH - gap * 6));
    board = { x: Math.round((W - size + (o.evalBar === "left" ? evalW + gap : -(evalW + gap))) / 2), y: Math.round((H - size - captionH - graphH) / 2), size };
  } else {
    const size = Math.round(H - bannerH * 2 - gap * 4);
    board = { x: Math.round(W * 0.06) + (o.evalBar === "left" ? evalW + gap : 0), y: Math.round((H - size) / 2), size };
    side = { x: board.x + size + gap * 3 + (o.evalBar === "right" ? evalW + gap : 0), y: board.y, w: 0, h: size };
    side.w = W - side.x - Math.round(W * 0.05);
  }
  const evalRect = o.evalBar === "none" ? null : {
    x: o.evalBar === "left" ? board.x - evalW - gap : board.x + board.size + gap, y: board.y, w: evalW, h: board.size,
  };
  const bannerTop = { x: board.x, y: board.y - bannerH - gap / 2, w: board.size, h: bannerH };
  const bannerBottom = { x: board.x, y: board.y + board.size + gap / 2, w: board.size, h: bannerH };
  let caption, graph;
  if (side) {
    caption = { x: side.x, y: side.y + side.h * 0.32, w: side.w, h: side.h * 0.36 };
    graph = { x: side.x, y: side.y + side.h - graphH, w: side.w, h: graphH };
  } else {
    const below = bannerBottom.y + bannerH + gap;
    caption = { x: gap * 2, y: below, w: W - gap * 4, h: captionH };
    graph = { x: gap * 2, y: below + captionH + gap / 2, w: W - gap * 4, h: graphH };
  }
  return { W, H, board, evalRect, bannerTop, bannerBottom, caption, graph, side, portrait };
}

/* ───────── Dessin ───────── */

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function sqXY(L, sq, flipped) {
  const s = L.board.size / 8;
  const f = FILES.indexOf(sq[0]);
  const r = Number(sq[1]) - 1;
  return flipped ? { x: L.board.x + (7 - f) * s, y: L.board.y + r * s } : { x: L.board.x + f * s, y: L.board.y + (7 - r) * s };
}

function drawBackground(ctx, L, P) {
  const g = ctx.createLinearGradient(0, 0, L.W, L.H);
  g.addColorStop(0, P.bg);
  g.addColorStop(1, P.surface);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, L.W, L.H);
  const r = ctx.createRadialGradient(L.W * 0.8, L.H * 0.1, 0, L.W * 0.8, L.H * 0.1, Math.max(L.W, L.H) * 0.7);
  r.addColorStop(0, P.accent + "22");
  r.addColorStop(1, "transparent");
  ctx.fillStyle = r;
  ctx.fillRect(0, 0, L.W, L.H);
}

function drawBoard(ctx, L, P, st) {
  const { size, x, y } = L.board;
  const s = size / 8;
  ctx.save();
  ctx.shadowColor = "#0008";
  ctx.shadowBlur = s * 0.6;
  ctx.shadowOffsetY = s * 0.15;
  roundRect(ctx, x, y, size, size, s * 0.08);
  ctx.fillStyle = P.dark;
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, x, y, size, size, s * 0.08);
  ctx.clip();
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    ctx.fillStyle = (r + f) % 2 ? P.dark : P.light;
    ctx.fillRect(x + f * s, y + r * s, s + 0.5, s + 0.5);
  }
  if (st.lastMove) {
    ctx.fillStyle = P.accent + "70";
    for (const sq of [st.lastMove.from, st.lastMove.to]) {
      const p = sqXY(L, sq, st.flipped);
      ctx.fillRect(p.x, p.y, s, s);
    }
  }
  // Coordonnées
  ctx.font = `600 ${Math.round(s * 0.18)}px ${P.body}`;
  for (let i = 0; i < 8; i++) {
    const file = st.flipped ? FILES[7 - i] : FILES[i];
    ctx.fillStyle = (i + 7) % 2 === 0 ? P.dark : P.light;
    ctx.textAlign = "right";
    ctx.fillText(file, x + (i + 1) * s - s * 0.06, y + size - s * 0.06);
    ctx.fillStyle = i % 2 === 0 ? P.dark : P.light;
    ctx.textAlign = "left";
    ctx.fillText(String(st.flipped ? i + 1 : 8 - i), x + s * 0.05, y + i * s + s * 0.22);
  }
  // Pièces (avec glissement de la pièce jouée)
  const moving = st.anim;
  for (const p of piecesFromFen(st.fen)) {
    if (moving && p.square === moving.from) continue; // la pièce jouée est dessinée à part
    const pos = sqXY(L, p.square, st.flipped);
    ctx.drawImage(images[p.color + p.type], pos.x, pos.y, s, s);
  }
  if (moving) {
    const a = sqXY(L, moving.from, st.flipped), b = sqXY(L, moving.to, st.flipped);
    const k = ease(moving.t);
    ctx.save();
    ctx.shadowColor = "#0006";
    ctx.shadowBlur = s * 0.25 * Math.sin(Math.PI * k);
    ctx.drawImage(images[moving.piece], lerp(a.x, b.x, k), lerp(a.y, b.y, k) - Math.sin(Math.PI * k) * s * 0.12, s, s);
    ctx.restore();
  }
  ctx.restore();
}

function drawArrow(ctx, L, P, from, to, flipped, alpha) {
  const s = L.board.size / 8;
  const a = sqXY(L, from, flipped), b = sqXY(L, to, flipped);
  const ax = a.x + s / 2, ay = a.y + s / 2, bx = b.x + s / 2, by = b.y + s / 2;
  const ang = Math.atan2(by - ay, bx - ax);
  const head = s * 0.34;
  ctx.save();
  ctx.globalAlpha = alpha * 0.85;
  ctx.strokeStyle = ctx.fillStyle = P.accent2;
  ctx.lineWidth = s * 0.16;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx - Math.cos(ang) * head * 0.9, by - Math.sin(ang) * head * 0.9);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx - Math.cos(ang - 0.5) * head, by - Math.sin(ang - 0.5) * head);
  ctx.lineTo(bx - Math.cos(ang + 0.5) * head, by - Math.sin(ang + 0.5) * head);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBadge(ctx, L, P, sq, cat, flipped, t) {
  const s = L.board.size / 8;
  const p = sqXY(L, sq, flipped);
  const r = s * 0.22 * (t < 1 ? ease(t) * 1.15 - Math.max(0, ease(t) - 0.85) : 1);
  const cx = Math.min(p.x + s * 0.92, L.board.x + L.board.size - r), cy = Math.max(p.y + s * 0.08, L.board.y + r);
  ctx.save();
  ctx.shadowColor = "#0007";
  ctx.shadowBlur = s * 0.1;
  ctx.fillStyle = P.cats[cat];
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#0b0d10";
  ctx.font = `700 ${Math.round(r * 1.05)}px ${P.body}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(CATEGORIES[cat].symbol, cx, cy + r * 0.05);
  ctx.textBaseline = "alphabetic";
}

function drawEvalBar(ctx, L, P, win, label, flipped) {
  const R = L.evalRect;
  if (!R) return;
  ctx.save();
  roundRect(ctx, R.x, R.y, R.w, R.h, R.w * 0.25);
  ctx.clip();
  ctx.fillStyle = P.evalB;
  ctx.fillRect(R.x, R.y, R.w, R.h);
  ctx.fillStyle = P.evalW;
  const hw = (win / 100) * R.h;
  if (flipped) ctx.fillRect(R.x, R.y, R.w, hw);
  else ctx.fillRect(R.x, R.y + R.h - hw, R.w, hw);
  ctx.restore();
  ctx.font = `600 ${Math.round(R.w * 0.36)}px ${P.mono}`;
  ctx.textAlign = "center";
  const whiteSide = win >= 50;
  ctx.fillStyle = whiteSide ? P.evalB : P.evalW;
  const atBottom = whiteSide !== flipped;
  ctx.fillText(label, R.x + R.w / 2, atBottom ? R.y + R.h - R.w * 0.3 : R.y + R.w * 0.55);
}

function drawBanner(ctx, L, P, rect, info) {
  if (!rect.h) return;
  ctx.fillStyle = P.text;
  ctx.font = `600 ${Math.round(rect.h * 0.46)}px ${P.body}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const chip = rect.h * 0.42;
  ctx.fillStyle = info.color === "w" ? "#f2efe6" : "#22252b";
  roundRect(ctx, rect.x, rect.y + rect.h / 2 - chip / 2, chip, chip, chip * 0.2);
  ctx.fill();
  ctx.fillStyle = P.text;
  ctx.fillText(info.name, rect.x + chip * 1.6, rect.y + rect.h / 2);
  const nameW = ctx.measureText(info.name).width;
  if (info.rating) {
    ctx.fillStyle = P.muted;
    ctx.font = `400 ${Math.round(rect.h * 0.38)}px ${P.body}`;
    ctx.fillText(`(${info.rating})`, rect.x + chip * 1.6 + nameW + rect.h * 0.25, rect.y + rect.h / 2);
  }
  if (info.clock != null) {
    ctx.font = `500 ${Math.round(rect.h * 0.42)}px ${P.mono}`;
    const txt = formatClock(info.clock);
    const tw = ctx.measureText(txt).width + rect.h * 0.5;
    ctx.fillStyle = info.active ? P.accent : P.surface2;
    roundRect(ctx, rect.x + rect.w - tw, rect.y + rect.h * 0.12, tw, rect.h * 0.76, rect.h * 0.15);
    ctx.fill();
    ctx.fillStyle = info.active ? P.bg : P.text;
    ctx.textAlign = "center";
    ctx.fillText(txt, rect.x + rect.w - tw / 2, rect.y + rect.h / 2);
  }
  ctx.textBaseline = "alphabetic";
}

function wrap(ctx, text, maxW) {
  const words = text.split(" ");
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function drawCaption(ctx, L, P, cap, t) {
  const R = L.caption;
  if (!R || !cap) return;
  const unit = Math.min(L.W, L.H);
  ctx.save();
  ctx.globalAlpha = ease(t * 3);
  ctx.textAlign = L.side ? "left" : "center";
  const cx = L.side ? R.x : R.x + R.w / 2;
  let y = R.y + unit * 0.045;
  ctx.font = `600 ${Math.round(unit * 0.05)}px ${P.display}`;
  ctx.fillStyle = P.text;
  ctx.fillText(cap.move, cx, y);
  if (cap.category) {
    y += unit * 0.05;
    ctx.font = `700 ${Math.round(unit * 0.034)}px ${P.body}`;
    ctx.fillStyle = P.cats[cap.category];
    ctx.fillText(`${CATEGORIES[cap.category].symbol}  ${CATEGORIES[cap.category].label}`, cx, y);
  }
  if (cap.detail) {
    ctx.font = `400 ${Math.round(unit * 0.024)}px ${P.body}`;
    ctx.fillStyle = P.muted;
    for (const line of wrap(ctx, cap.detail, R.w).slice(0, 3)) {
      y += unit * 0.034;
      ctx.fillText(line, cx, y);
    }
  }
  ctx.restore();
}

function drawGraph(ctx, L, P, wins, upto, cats) {
  const R = L.graph;
  if (!R || !wins || R.h <= 0) return;
  ctx.save();
  roundRect(ctx, R.x, R.y, R.w, R.h, 6);
  ctx.clip();
  ctx.fillStyle = P.evalB;
  ctx.fillRect(R.x, R.y, R.w, R.h);
  const n = wins.length - 1;
  const X = (i) => R.x + (i / n) * R.w;
  const Y = (w) => R.y + R.h - (w / 100) * R.h;
  ctx.beginPath();
  ctx.moveTo(R.x, R.y + R.h);
  const lim = Math.floor(upto);
  for (let i = 0; i <= lim; i++) ctx.lineTo(X(i), Y(wins[i]));
  if (lim < n) {
    const f = upto - lim;
    ctx.lineTo(lerp(X(lim), X(lim + 1), f), lerp(Y(wins[lim]), Y(wins[lim + 1]), f));
    ctx.lineTo(lerp(X(lim), X(lim + 1), f), R.y + R.h);
  } else ctx.lineTo(X(n), R.y + R.h);
  ctx.closePath();
  ctx.fillStyle = P.evalW;
  ctx.fill();
  ctx.strokeStyle = P.muted + "80";
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.moveTo(R.x, R.y + R.h / 2);
  ctx.lineTo(R.x + R.w, R.y + R.h / 2);
  ctx.stroke();
  ctx.setLineDash([]);
  cats.forEach((c, i) => {
    if (i + 1 > upto || !["brilliant", "great", "mistake", "blunder"].includes(c)) return;
    ctx.fillStyle = P.cats[c];
    ctx.beginPath();
    ctx.arc(X(i + 1), Y(wins[i + 1]), Math.max(3, R.h * 0.07), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

function drawTitleCard(ctx, L, P, lines, t, fadeOut) {
  const unit = Math.min(L.W, L.H);
  const a = fadeOut ? Math.min(ease(t * 2.5), 1 - ease((t - 0.8) * 5)) : ease(t * 2.5);
  ctx.save();
  ctx.fillStyle = P.bg + "e6";
  ctx.globalAlpha = Math.max(0, a);
  ctx.fillRect(0, 0, L.W, L.H);
  ctx.textAlign = "center";
  let y = L.H / 2 - (lines.length - 1) * unit * 0.045;
  for (const [i, ln] of lines.entries()) {
    const k = ease(t * 2.5 - i * 0.15);
    ctx.globalAlpha = Math.max(0, Math.min(a, k));
    ctx.font = ln.font.replace("{u}", String(Math.round(unit * ln.size)));
    ctx.fillStyle = ln.color;
    ctx.fillText(ln.text, L.W / 2, y + (1 - k) * unit * 0.03);
    y += unit * (ln.size + 0.035);
  }
  ctx.restore();
}

/**
 * Dessine l'image du montage à l'instant t.
 * @param {CanvasRenderingContext2D} ctx
 */
export function drawFrame(ctx, now, { game, analysis, timeline, options: o, palette: P }) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const L = layout(W, H, o);
  const { seg, progress } = frameAt(timeline, now);
  const flipped = o.flipped;
  const H_ = game.headers;

  // Quel demi-coup ? (avant le premier coup : position de départ)
  const firstSeg = timeline.segs.find((s) => s.kind === "move");
  let ply = -1, anim = null, moveT = 1;
  if (seg.kind === "move") {
    ply = seg.ply;
    const animDur = Math.min(0.35, seg.dur * 0.45); // glissement : 0,35 s max
    moveT = o.animate ? Math.min(1, (progress * seg.dur) / animDur) : 1;
  } else if (seg.kind === "hold" || seg.kind === "outro") ply = timeline.segs.filter((s) => s.kind === "move").at(-1)?.ply ?? -1;
  else ply = (firstSeg?.ply ?? 0) - 1;

  const p = ply >= 0 ? game.plies[ply] : null;
  const pa = ply >= 0 ? analysis?.plies[ply] : null;
  const fen = p ? (moveT < 1 ? p.fenBefore : p.fenAfter) : (firstSeg ? game.plies[firstSeg.ply].fenBefore : game.startFen);
  if (p && moveT < 1) anim = { from: p.from, to: p.to, piece: p.color + (p.promotion ? "p" : p.piece), t: moveT };

  drawBackground(ctx, L, P);

  // Bandeaux joueurs (le bas = camp du point de vue)
  const clockOf = (color) => {
    for (let i = ply; i >= 0; i--) if (game.plies[i].color === color && game.plies[i].clock != null) return game.plies[i].clock;
    return null;
  };
  const turn = p ? (p.color === "w" ? "b" : "w") : "w";
  const info = (c) => ({ color: c, name: (c === "w" ? H_.White : H_.Black) || (c === "w" ? t("Blancs") : t("Noirs")), rating: c === "w" ? H_.WhiteElo : H_.BlackElo, clock: clockOf(c), active: turn === c });
  if (o.banners) {
    drawBanner(ctx, L, P, L.bannerTop, info(flipped ? "w" : "b"));
    drawBanner(ctx, L, P, L.bannerBottom, info(flipped ? "b" : "w"));
  }

  drawBoard(ctx, L, P, { fen, flipped, lastMove: p && moveT >= 1 ? { from: p.from, to: p.to } : null, anim });

  // Après le coup : flèche du meilleur coup + pastille
  if (p && pa && moveT >= 1) {
    const after = progress;
    if (o.arrow && pa.bestUci && pa.bestUci !== p.uci && ["inaccuracy", "mistake", "blunder"].includes(pa.category)) {
      drawArrow(ctx, L, P, pa.bestUci.slice(0, 2), pa.bestUci.slice(2, 4), flipped, ease((after - 0.45) * 4));
    }
    if (o.badges && !(o.badgesKeyOnly && !["brilliant", "great", "inaccuracy", "mistake", "blunder"].includes(pa.category))) {
      drawBadge(ctx, L, P, p.to, pa.category, flipped, Math.min(1, (after - 0.3) * 4));
    }
  }

  // Barre d'éval (interpolée pendant le coup)
  if (analysis) {
    const idx = ply + 1;
    const wBefore = analysis.positions[Math.max(0, idx - 1)]?.win ?? 50;
    const wAfter = analysis.positions[Math.max(0, idx)]?.win ?? 50;
    const win = seg.kind === "move" ? lerp(wBefore, wAfter, ease(Math.min(1, progress * 2))) : wAfter;
    drawEvalBar(ctx, L, P, win, o.evalNumbers ? formatEval(analysis.positions[Math.max(0, idx)]?.eval).replace("+", "") : "", flipped);
    if (o.graph) drawGraph(ctx, L, P, analysis.positions.map((x) => x.win), seg.kind === "move" ? ply + Math.min(1, progress * 2) : ply + 1, analysis.plies.map((x) => x.category));
  }

  // Légende
  if (o.caption && p && seg.kind !== "outro") {
    const showCat = pa && o.captionCategory;
    drawCaption(ctx, L, P, {
      move: moveLabel(p),
      category: showCat ? pa.category : null,
      detail: showCat && o.captionDetail ? (pa.explanations?.[0]?.text ?? (pa.bestSan && pa.bestUci !== p.uci && ["mistake", "blunder", "inaccuracy"].includes(pa.category) ? t("Meilleur : {coup}", { coup: sanLocal(pa.bestSan) }) : "")) : "",
    }, seg.kind === "move" ? progress : 1);
  }

  // Filigrane
  if (o.watermark) {
    ctx.font = `500 ${Math.round(Math.min(W, H) * 0.022)}px ${P.body}`;
    ctx.fillStyle = P.muted;
    ctx.textAlign = "right";
    ctx.fillText(o.watermark, W - Math.min(W, H) * 0.03, H - Math.min(W, H) * 0.03);
  }

  // Intro / outro
  if (seg.kind === "intro") {
    drawTitleCard(ctx, L, P, [
      { text: o.title || t("Analyse de partie"), font: `600 {u}px ${P.display}`, size: 0.075, color: P.text },
      { text: `${info("w").name}  vs  ${info("b").name}`, font: `500 {u}px ${P.body}`, size: 0.038, color: P.accent },
      { text: [H_.Event, analysis?.opening?.name].filter((x) => x && x !== "?").join(" · "), font: `400 {u}px ${P.body}`, size: 0.026, color: P.muted },
    ], progress, true);
  } else if (seg.kind === "outro") {
    const acc = analysis ? t("Précision : {w} % – {b} %", { w: analysis.accuracy.w?.toFixed(1) ?? "–", b: analysis.accuracy.b?.toFixed(1) ?? "–" }) : "";
    drawTitleCard(ctx, L, P, [
      { text: RESULT[H_.Result] ?? t("Fin de partie"), font: `600 {u}px ${P.display}`, size: 0.07, color: P.text },
      { text: acc, font: `500 {u}px ${P.mono}`, size: 0.032, color: P.accent },
      { text: t("Analysé · analyseur de coups basé sur Stockfish"), font: `400 {u}px ${P.body}`, size: 0.024, color: P.muted },
    ], progress, false);
  }
}

const RESULT = { "1-0": t("Victoire des Blancs"), "0-1": t("Victoire des Noirs"), "1/2-1/2": t("Partie nulle") };
