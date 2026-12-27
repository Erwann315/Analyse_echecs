/**
 * Tests automatiques d'Analysé — s'exécutent dans le navigateur (aucun outil à installer) :
 *   http://localhost:8080/tests/
 * Résultat : window.__results = { passed, failed, total, failures: [...] }.
 *
 * Chaque test est une fonction qui lève une erreur si la vérification échoue.
 */
import { winPercent, moveAccuracy, gameAccuracy, formatEval, evalToCp } from "../js/core/evaluation.js";
import { classifyMove, materialBalance } from "../js/core/classify.js";
import { phaseOf, resultFor } from "../js/stats/gameStats.js";
import { buildTimeline, frameAt } from "../js/video/timeline.js";
import { pickMoments } from "../js/training/moments.js";
import { review, loadDeck } from "../js/training/deck.js";
import { exportAnnotatedPgn } from "../js/core/pgnExport.js";
import { parseGame, splitPgn, parseMany, formatClock, sanLocal, SAMPLE_PGN, MAX_PGN_BYTES, engineCanPlay } from "../js/core/game.js";
import { parseInfo } from "../js/core/engine.js";
import { isEnPrise } from "../js/core/tactics.js";
import { epd } from "../js/core/openings.js";
import { makeShareUrl, readSharedPgn } from "../js/utils/share.js";
import { str, num, oneOf, isUci, looksLikeFen, sanitizeLike } from "../js/utils/validate.js";
import { boardColors, HEX } from "../js/utils/boardThemes.js";
import { h } from "../js/utils/dom.js";
import { estimateElo, eloFromAccuracy } from "../js/stats/eloEstimate.js";
import { computeProfileStats, openingOf } from "../js/stats/profileStats.js";
import { filterGames, summarize, summarizeGames, loadFilters, DEFAULT_FILTERS, trend, toCsv } from "../js/stats/batchSelect.js";
import { Chess } from "../vendor/chess.js";
import { t, domTexts } from "../js/i18n/index.js";

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const eq = (a, b, msg = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} attendu ${JSON.stringify(b)}, obtenu ${JSON.stringify(a)}`); };
const ok = (c, msg = "condition fausse") => { if (!c) throw new Error(msg); };
const near = (a, b, tol, msg = "") => ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);
const throws = (fn, msg = "devait lever une erreur") => { try { fn(); } catch { return; } throw new Error(msg); };

/* ───────── evaluation.js ───────── */
test("win% : 0 cp = 50 %", () => near(winPercent({ cp: 0 }), 50, 1e-9));
test("win% : +1000 cp ≈ 97,5 %, mat = même valeur", () => { near(winPercent({ cp: 1000 }), 97.5, 0.3); eq(winPercent({ mate: 3 }), winPercent({ cp: 1000 })); });
test("win% : symétrie blancs/noirs", () => near(winPercent({ cp: 300 }) + winPercent({ cp: -300 }), 100, 1e-9));
test("win% : cp borné à ±1000", () => eq(evalToCp({ cp: 99999 }), 1000));
test("précision d'un coup : aucune perte = 100", () => eq(moveAccuracy(50, 50), 100));
test("précision d'un coup : décroît avec la perte, reste dans [0,100]", () => {
  const a = moveAccuracy(50, 45), b = moveAccuracy(50, 30), c = moveAccuracy(50, 0);
  ok(a > b && b > c, "pas monotone"); ok(c >= 0 && a <= 100, "hors bornes");
});
test("précision de partie : partie parfaite ≈ 100 %", () => { const g = gameAccuracy(new Array(21).fill(50)); ok(g.w > 99 && g.b > 99, JSON.stringify(g)); });
test("précision de partie : les gaffes baissent la précision", () => {
  // Le coup n° 5 (indice 4) est un coup des Blancs : les chances des Blancs passent de 56 % à 20 %.
  const bad = gameAccuracy([50, 52, 53, 55, 56, 20, 18, 17, 15, 14, 12]);
  const good = gameAccuracy([50, 52, 53, 55, 56, 57, 58, 58, 59, 60, 61]);
  ok(bad.w < good.w - 5, `blancs : ${bad.w} devrait être nettement sous ${good.w}`);
});
test("formatEval : +1.3, −M2, et jamais « −0.0 »", () => {
  eq(formatEval({ cp: 130 }), "+1.3"); eq(formatEval({ cp: -250 }), "−2.5"); eq(formatEval({ mate: -2 }), "−M2"); eq(formatEval({ cp: -3 }), "0.0");
});

/* ───────── classify.js ───────── */
const base = { winBefore: 50, winAfter: 50, isBest: false, secondWin: null, mateBefore: null, mateAfter: null, legalCount: 20, isBook: false, isSacrifice: false, isRecapture: false, prevOpponentLoss: 0 };
const cat = (o) => classifyMove({ ...base, ...o }).category;
test("classification : seuils 0,5 / 2 / 5 / 10 / 15", () => {
  eq(cat({ winBefore: 60, winAfter: 59.7 }), "best");
  eq(cat({ winBefore: 60, winAfter: 58.5 }), "excellent");
  eq(cat({ winBefore: 60, winAfter: 56.5 }), "good");
  eq(cat({ winBefore: 60, winAfter: 52 }), "inaccuracy");
  eq(cat({ winBefore: 60, winAfter: 47 }), "mistake");
  eq(cat({ winBefore: 60, winAfter: 40 }), "blunder");
});
test("classification : coup unique forcé, théorique, meilleur coup", () => {
  eq(cat({ legalCount: 1 }), "forced"); eq(cat({ isBook: true }), "book"); eq(cat({ isBest: true }), "best");
});
test("classification : une perte négative (bruit) vaut 0", () => eq(classifyMove({ ...base, winBefore: 40, winAfter: 60 }).loss, 0));
test("classification : mat manqué n'est jamais « bon » ni une gaffe si on reste gagnant", () => {
  const r = classifyMove({ ...base, winBefore: 100, winAfter: 98, mateBefore: 3, mateAfter: null });
  eq(r.category, "inaccuracy"); ok(r.tags.includes("mate-missed"));
});
test("classification : garder le mat est « excellent » ou mieux", () => ok(["best", "excellent"].includes(cat({ winBefore: 100, winAfter: 100, mateBefore: 4, mateAfter: 2 }))));
test("classification : reprise obligatoire ≠ coup unique", () => {
  const u = { isBest: true, secondWin: 20, winBefore: 60, winAfter: 60 };
  eq(cat({ ...u, isRecapture: true }), "best"); eq(cat({ ...u, isRecapture: false }), "great");
});
test("classification : sacrifice sain = brillant, mais pas si la partie était déjà gagnée", () => {
  eq(cat({ isSacrifice: true, isBest: true, winBefore: 50, winAfter: 55 }), "brilliant");
  ok(cat({ isSacrifice: true, isBest: true, winBefore: 95, winAfter: 96 }) !== "brilliant", "brillant dans une position gagnée");
});
test("classification : occasion manquée = étiquette, pas catégorie", () => {
  const r = classifyMove({ ...base, winBefore: 70, winAfter: 55, prevOpponentLoss: 20 });
  ok(r.tags.includes("miss")); eq(r.category, "blunder");
});

/* ───────── game.js ───────── */
test("PGN d'exemple : 33 demi-coups, joueurs lus", () => { const g = parseGame(SAMPLE_PGN); eq(g.plies.length, 33); eq(g.headers.White, "Paul Morphy"); });
test("positions que Stockfish refuserait : roi adverse en prise, 17 pièces, 9 pions → refusées avant le moteur", () => {
  ok(engineCanPlay("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"));
  ok(!engineCanPlay("4k3/4R3/8/8/8/8/8/4K3 w - - 0 1"), "roi noir en échec alors que les blancs ont le trait");
  ok(!engineCanPlay("4k3/8/8/8/8/PPPPPPPP/P7/4K3 w - - 0 1"), "9 pions");
  let refused = false;
  try { parseGame('[SetUp "1"]\n[FEN "4k3/4R3/8/8/8/8/8/4K3 w - - 0 1"]\n\n1. Kd1 *'); } catch { refused = true; }
  ok(refused, "le PGN piégé doit être refusé");
});
test("fichier piégé : 14 000 coups refusés vite, et la lecture s'arrête à la première partie valide", () => {
  const huge = Array.from({ length: 3000 }, (_, i) => `${i + 1}. Nf3 Nf6 ${i + 1}... Ng1`).join(" ").slice(0, 79_000);
  const t0 = performance.now();
  let refused = false;
  try { parseGame(huge); } catch { refused = true; }
  ok(refused && performance.now() - t0 < 200, `refus en ${Math.round(performance.now() - t0)} ms`);
  const r = parseMany(`${SAMPLE_PGN}\n\n${SAMPLE_PGN}\n\n${SAMPLE_PGN}`);
  eq(r.games.length, 1); eq(r.total, 3);
});
test("en-têtes piégés : nom borné à 80 caractères, Elo absurde ignoré, Elo normal gardé", () => {
  const g = parseGame(`[White "${"x".repeat(5000)}"]\n[WhiteElo "1e999"]\n[BlackElo "2450"]\n\n1. e4 e5 *`);
  eq(g.headers.White.length, 80); eq(g.headers.WhiteElo, undefined); eq(g.headers.BlackElo, "2450");
});
test("PGN : FEN de départ avec les Noirs au trait, numérotation juste", () => {
  const g = parseGame('[SetUp "1"]\n[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]\n\n1... e5 2. Nf3 *');
  eq(g.plies[0].color, "b"); eq(g.plies[0].moveNumber, 1); eq(g.plies[1].moveNumber, 2); eq(g.plies[1].color, "w");
});
test("PGN : horloges et temps passé (180+2)", () => {
  const g = parseGame('[TimeControl "180+2"]\n\n1. e4 {[%clk 0:02:59]} e5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:55]} Nc6 {[%clk 0:02:50]} *');
  eq(g.plies[0].clock, 179); eq(g.plies[0].timeSpent, 3); eq(g.plies[2].timeSpent, 6);
});
test("PGN : promotion, roque et prise en passant", () => {
  const promo = parseGame("1. e4 d5 2. exd5 c6 3. dxc6 Nf6 4. cxb7 Nc6 5. bxa8=Q *");
  eq(promo.plies.at(-1).promotion, "q"); eq(promo.plies.at(-1).uci, "b7a8q");
  const castle = parseGame("1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 *"); ok(castle.plies.some((p) => p.san === "O-O"), "roque perdu");
  const ep = parseGame("1. e4 a6 2. e5 d5 3. exd6 *"); eq(ep.plies.at(-1).captured, "p");
});
test("PGN : variantes, NAG et commentaires sont ignorés proprement", () => {
  const g = parseGame("1. e4 $1 (1. d4 d5) e5 {commentaire} 2. Nf3 $2 Nc6 *"); eq(g.plies.length, 4);
});
test("PGN : partie d'un seul coup", () => eq(parseGame("1. e4 *").plies.length, 1));
test("PGN : texte invalide ou sans coups → erreur claire", () => { throws(() => parseGame("n'importe quoi")); throws(() => parseGame('[Event "x"]\n\n*')); });
test("PGN : plusieurs parties découpées, une invalide ignorée, la première lisible retenue", () => {
  const three = '[Event "C"]\n\n1. zz *\n\n[Event "A"]\n\n1. e4 e5 *\n\n[Event "B"]\n\n1. d4 d5 *';
  eq(splitPgn(three).length, 3); const r = parseMany(three);
  eq(r.games.length, 1); eq(r.games[0].headers.Event, "A"); eq(r.errors.length, 1); eq(r.total, 3);
});
test("PGN : texte trop volumineux refusé", () => ok(parseMany("a".repeat(MAX_PGN_BYTES + 1)).errors.length === 1));
test("horloge : 7,3 s → 0:07.3 ; 65 s → 1:05 ; 3725 s → 1:02:05", () => { eq(formatClock(7.3, { tenths: true }), "0:07.3"); eq(formatClock(65), "1:05"); eq(formatClock(3725), "1:02:05"); });
test("SAN française : Nf3 → Cf3, Qxd5+ → Dxd5+", () => { eq(sanLocal("Nf3"), "Cf3"); eq(sanLocal("Qxd5+"), "Dxd5+"); eq(sanLocal("O-O"), "O-O"); });

/* ───────── performance (anti-ReDoS) ───────── */
const timed = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
test("ReDoS : 50 000 sauts de ligne traités en < 300 ms", () => ok(timed(() => splitPgn("\n".repeat(50000) + "x")) < 300));
test("ReDoS : en-têtes piégés dans parseGame < 500 ms", () => ok(timed(() => { try { parseGame('[Event "a"]\n' + "\n".repeat(30000) + "1. e4 *"); } catch { /* ok */ } }) < 500));
test("ReDoS : accolades non fermées dans le lien de partage < 500 ms", async () => { const t = performance.now(); await makeShareUrl('[Event "' + "{".repeat(40000)); ok(performance.now() - t < 500); });

/* ───────── moteur / tactique ───────── */
test("UCI : lecture d'une ligne info (cp, mat, bornes ignorées)", () => {
  const a = parseInfo("info depth 14 seldepth 20 multipv 1 score cp 32 nodes 1 pv e2e4 e7e5"); eq([a.depth, a.cp, a.pv.length, a.multipv], [14, 32, 2, 1]);
  eq(parseInfo("info depth 9 multipv 2 score mate -3 pv a1a2").mate, -3);
  eq(parseInfo("info depth 9 score cp 10 lowerbound pv a1a2"), null);
});
test("tactique : cavalier attaqué par un pion = en prise ; pion défendu = non", () => {
  ok(isEnPrise(new Chess("4k3/8/3p4/4N3/8/8/8/4K3 w - - 0 1"), "e5", "w"), "cavalier devait être en prise");
  ok(!isEnPrise(new Chess("4k3/8/3n4/8/4P3/3P4/8/4K3 w - - 0 1"), "e4", "w"), "pion défendu signalé en prise");
});
test("ouvertures : la clé de position ignore les compteurs de coups", () => eq(epd("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"), epd("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 5 9")));

/* ───────── stats ───────── */
test("Elo estimé : croît avec la précision, fourchette ordonnée, refuse < 10 coups", () => {
  ok(eloFromAccuracy(90) > eloFromAccuracy(60));
  const e = estimateElo([{ accuracy: 85, moves: 30, rating: null, opponentRating: null, result: null }]);
  ok(e.low < e.value && e.value < e.high); eq(e.confidence, "faible");
  eq(estimateElo([{ accuracy: 100, moves: 1 }]), null);
});
test("profil : score, couleurs et ouvertures (Queen's / King's)", () => {
  const g = (result, color) => ({ result, color, timeClass: "blitz", date: new Date(), pgn: '[ECOUrl "https://www.chess.com/openings/Queens-Pawn-Opening"]', termination: "resigned", myRating: 1500 });
  const s = computeProfileStats([g("win", "w"), g("loss", "b"), g("draw", "w")]);
  eq([s.total.n, s.total.win, s.total.loss], [3, 1, 1]); near(s.total.score, 50, 1e-9); eq(openingOf(g().pgn), "Queen's Pawn Opening");
});

test("profil : choix des parties (cadence, période, couleur, résultat, sans maximum)", () => {
  const now = Date.UTC(2026, 11, 26);
  const day = 86_400_000;
  const g = (timeClass, ago, color, result) => ({ timeClass, color, result, date: new Date(now - ago * day) });
  const games = [g("blitz", 1, "w", "win"), g("bullet", 2, "b", "loss"), g("rapid", 10, "w", "draw"), g("blitz", 40, "b", "win"), g("blitz", 100, "w", "loss")];
  const f = (patch) => filterGames(games, { ...DEFAULT_FILTERS, results: ["win", "draw", "loss"], ...patch }, now);
  eq(f({}), [0, 1, 2, 3, 4]);
  eq(f({ excludedTc: ["bullet"] }), [0, 2, 3, 4], "sans bullet");
  eq(f({ days: 30 }), [0, 1, 2], "30 jours");
  eq(f({ color: "b" }), [1, 3], "Noirs");
  eq(f({ results: ["loss"] }), [1, 4], "défaites");
});
test("profil : tendance (récentes − anciennes) et export CSV sans formule injectée", () => {
  const d = (v, date) => ({ v, date });
  eq(trend([d(1, 1), d(2, 2), d(3, 3)]), null, "moins de 4 parties");
  eq(trend([d(90, 4), d(10, 1), d(20, 2), d(50, 3), d(80, 5)]), { delta: 85 - 15, half: 2 }, "triées par date, milieu écarté");
  const csv = toCsv(["a", "b"], [["=HYPERLINK(1)", 1.5], ["x;y", -2], ['say "hi"', null]], { sep: ";", decimal: "," });
  eq(csv, 'a;b\r\n\'=HYPERLINK(1);1,5\r\n"x;y";-2\r\n"say ""hi""";\r\n');
});
test("profil : moyenne, médiane (paire et impaire), max, min et partie concernée", () => {
  const s = summarize([{ v: 80, at: 0 }, { v: null, at: 1 }, { v: 60, at: 2 }, { v: 90, at: 3 }, { v: 70, at: 4 }]);
  eq([s.n, s.mean, s.median, s.max, s.maxAt, s.min, s.minAt], [4, 75, 75, 90, 3, 60, 2]);
  eq(summarize([{ v: 3, at: 0 }, { v: 1, at: 1 }, { v: 2, at: 2 }]).median, 2);
  eq(summarize([{ v: NaN, at: 0 }]), null, "aucune valeur");
  const one = { accuracy: 81.5, acpl: 40, counts: { blunder: 1 }, misses: 0, bestStreak: 6, byPhase: { opening: { accuracy: 90 }, middlegame: { accuracy: null }, endgame: { accuracy: null } }, time: null, bookExitMove: 7, moves: 30, opponentRating: 1500 };
  const keys = summarizeGames([one, { ...one, accuracy: 70.5, counts: {} }]).map((r) => r.stat.key);
  ok(keys.includes("accuracy") && keys.includes("blunder") && !keys.includes("time") && !keys.includes("endgame"), "statistiques sans valeur omises");
});
test("profil : filtres mémorisés relus comme non fiables", () => {
  const KEY = "analyse:profile-filters", saved = localStorage.getItem(KEY);
  localStorage.setItem(KEY, JSON.stringify({ excludedTc: ["bullet", 5, "x".repeat(99)], days: 12, color: "<b>", results: ["loss", "__proto__"] }));
  const f = loadFilters();
  eq([f.excludedTc, f.days, f.color, f.results], [["bullet"], 0, "both", ["loss"]]);
  saved == null ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, saved);
});

/* ───────── sécurité : stockage, partage, DOM, couleurs ───────── */
test("validation : bornes, listes fermées, FEN, coup UCI", () => {
  eq(str("a".repeat(500), 10, "x"), "x"); eq(num(1e9, 0, 10, 5), 5); eq(num(NaN, 0, 10, 5), 5); eq(oneOf("__proto__", ["a"], "a"), "a");
  ok(isUci("e2e4") && isUci("e7e8q") && !isUci("e2e9") && !isUci("<script>")); ok(looksLikeFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1") && !looksLikeFen("zz"));
});
test("validation : sanitizeLike ignore __proto__ et clés inconnues (pas de pollution de prototype)", () => {
  const evil = JSON.parse('{"__proto__":{"polluted":1},"constructor":{"x":1},"format":"16:9","inconnu":1}');
  const out = sanitizeLike(evil, { format: "9:16" });
  eq(Object.keys(out), ["format"]); ok(({}).polluted === undefined, "prototype pollué !");
});
test("couleurs d'échiquier : seuls les #RRGGBB sont acceptés", () => {
  ok(HEX.test("#a1B2c3")); ok(!HEX.test("red")); ok(!HEX.test("#fff")); ok(!HEX.test("#112233; background:url(x)")); ok(!HEX.test("url(http://evil)"));
  eq(boardColors({ board: "custom", boardLight: "red", boardDark: "#000000" }), null); eq(boardColors({ board: "vert" }).light, "#EEEED2"); eq(boardColors({ board: "style" }), null);
});
test("lien de partage : aller-retour fidèle", async () => { const pgn = '[White "A"]\n[Black "B"]\n\n1. e4 e5 *'; eq(await readSharedPgn(new URL(await makeShareUrl(pgn)).hash), pgn); });
test("lien de partage : bombe de décompression refusée vite", async () => {
  const big = new Uint8Array(40_000_000).fill(32);
  const packed = new Uint8Array(await new Response(new Blob([big]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  let bin = ""; for (const b of packed) bin += String.fromCharCode(b);
  const t = performance.now(); eq(await readSharedPgn("#/p/" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")), null); ok(performance.now() - t < 1500, "trop lent");
});
test("lien de partage : caractères interdits et jeton trop long refusés", async () => { eq(await readSharedPgn("#/p/<script>alert(1)</script>"), null); eq(await readSharedPgn("#/p/" + "A".repeat(25000)), null); eq(await readSharedPgn("#/accueil"), null); });
test("DOM h() : le texte n'est jamais interprété comme du HTML", () => {
  const el = h("div", {}, '<img src=x onerror="window.__xss=1">'); eq(el.children.length, 0); ok(el.textContent.includes("<img")); ok(window.__xss === undefined);
});
test("DOM h() : refuse javascript:, data:, hôtes externes http et on* en texte", () => {
  throws(() => h("a", { href: "javascript:alert(1)" })); throws(() => h("a", { href: "data:text/html,<script>1</script>" }));
  throws(() => h("img", { src: "http://evil.example/x.png" })); throws(() => h("a", { onclick: "alert(1)" }));
  h("a", { href: "#/stats" }); h("a", { href: "blob:http://localhost/abc" }); h("a", { href: "https://lichess.org/x" });
});

/* ───────── attaques rejouées en tests permanents ───────── */
const shuffle = (n) => '[Event "long"]\n\n' + Array.from({ length: n / 4 }, (_, i) => `${i * 2 + 1}. Nf3 Nf6 ${i * 2 + 2}. Ng1 Ng8`).join(" ") + " *";
test("anti-DoS : une partie de 600 demi-coups passe, 604 est refusée, 40 000 refusée très vite", () => {
  eq(parseGame(shuffle(600)).plies.length, 600);
  throws(() => parseGame(shuffle(604)), "604 demi-coups auraient dû être refusés");
  ok(timed(() => throws(() => parseGame(shuffle(40000)))) < 100, "refus trop lent");
});
test("cache d'évaluations : les entrées empoisonnées sont rejetées, les légitimes acceptées", async () => {
  const { cleanLines } = await import("../js/core/analyzer.js");
  for (const bad of ["<img src=x>", 42, [], [{ ev: null, pv: [] }], [{ ev: { cp: "abc" }, pv: [] }], [{ ev: { cp: 1e308 }, pv: [] }], [{ ev: { mate: 1e9 }, pv: [] }], [{ ev: { cp: 1 }, pv: ["<script>"] }], [{ ev: { cp: 1 }, pv: new Array(1e6).fill("e2e4") }]]) eq(cleanLines(bad), null, JSON.stringify(bad).slice(0, 40));
  ok(cleanLines([{ ev: { cp: 25, mate: null }, pv: ["e2e4", "e7e8q"] }]) !== null);
});
test("serveur : fichiers sensibles et listings introuvables", async () => {
  for (const p of ["/serve.py", "/check_vendor.py", "/vendor.sha256", "/.claude/launch.json", "/js/", "/vendor/", "/js/..%2fserve.py"]) eq((await fetch(p)).status, 404, p);
});
test("serveur : en-têtes de sécurité présents", async () => {
  const r = await fetch("/"); const csp = r.headers.get("content-security-policy") || "";
  ok(csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'none'") && !/'unsafe-(inline|eval)'/.test(csp), "CSP faible : " + csp); // 'wasm-unsafe-eval' (Stockfish) est voulu
  eq(r.headers.get("x-content-type-options"), "nosniff"); eq(r.headers.get("x-frame-options"), "DENY"); eq(r.headers.get("referrer-policy"), "no-referrer");
});
test("CSP : eval() et new Function() sont bloqués", () => { throws(() => eval("1+1"), "eval autorisé !"); throws(() => new Function("return 1")(), "new Function autorisé !"); });
test("CSP : un script inline injecté ne s'exécute pas", async () => {
  window.__inline = 0; const s = document.createElement("script"); s.textContent = "window.__inline = 1"; document.body.append(s);
  await new Promise((r) => setTimeout(r, 100)); s.remove(); ok(window.__inline === 0, "script inline exécuté !");
});

/* ───────── publication : polices locales, licences ───────── */
test("polices : hébergées dans le projet, plus aucun domaine Google dans la CSP", async () => {
  const csp = (await fetch("/")).headers.get("content-security-policy") || "";
  ok(!/google|gstatic/i.test(csp), "la CSP autorise encore Google : " + csp);
  for (const style of ["laiton", "aurore", "papier", "bordeaux", "ocean"]) {
    const r = await fetch(`/fonts/${style}.css`); eq(r.status, 200, style);
    const css = await r.text(); ok(css.includes("@font-face") && !css.includes("http"), `${style}.css doit référencer des fichiers locaux`);
  }
});
test("licences : LICENSE (GPL v3), CREDITS et textes des composants sont servis", async () => {
  ok((await (await fetch("/LICENSE")).text()).includes("GNU GENERAL PUBLIC LICENSE"));
  for (const p of ["/CREDITS.md", "/vendor/LICENSES/chess.js-BSD-2-Clause.txt", "/vendor/LICENSES/three.js-MIT.txt", "/vendor/LICENSES/stockfish.js-GPL-3.0.txt", "/fonts/licenses/fraunces-OFL.txt"]) eq((await fetch(p)).status, 200, p);
});
test("serveur : les fichiers de développement ne sont pas exposés", async () => {
  for (const p of ["/build_dist.py", "/check_vendor.py", "/serve.py", "/.gitignore"]) eq((await fetch(p)).status, 404, p);
});

/* ───────── cas limites des modules principaux ───────── */
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
/** Exécute `fn` en sauvegardant puis en restaurant une clé de localStorage. */
const withStorage = async (key, value, fn) => {
  const old = localStorage.getItem(key);
  localStorage.setItem(key, value);
  try { return await fn(); } finally { old === null ? localStorage.removeItem(key) : localStorage.setItem(key, old); }
};

test("matériel : position de départ = 0 ; sans la dame noire = +9", () => {
  eq(materialBalance(START), 0); eq(materialBalance("rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"), 9);
});
test("phases : ouverture, milieu de jeu, finale", () => {
  eq(phaseOf(START, 0), "opening"); eq(phaseOf(START, 30), "middlegame"); eq(phaseOf("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", 5), "endgame");
});
test("résultat d'une partie : null si la partie n'est pas terminée", () => {
  eq(resultFor("*", "w"), null); eq(resultFor("1-0", "w"), "win"); eq(resultFor("1-0", "b"), "loss"); eq(resultFor("1/2-1/2", "b"), "draw");
});
test("précision de partie : le camp qui joue en premier est bien pris en compte (Noirs)", () => {
  const g = gameAccuracy([50, 60, 60, 60], "b"); ok(g.w >= 99 && g.b < 100, JSON.stringify(g));
});
test("pendule : 7,96 s → 0:08.0 (arrondi avant de découper)", () => { eq(formatClock(7.96, { tenths: true }), "0:08.0"); eq(formatClock(7.3, { tenths: true }), "0:07.3"); });
test("timeline vidéo : durée, segment à l'instant t, plage inversée sans erreur", () => {
  const game = { plies: [{}, {}, {}] }; const o = { intro: false, outro: false, secondsPerMove: 1, mode: "all", slowOnKey: false, fromPly: 0, toPly: 3 };
  const tl = buildTimeline(game, null, o); near(tl.duration, 4.4, 1e-9); eq(frameAt(tl, 2.5).seg.ply, 2); eq(frameAt(tl, 99).seg.kind, "hold");
  ok(buildTimeline(game, null, { ...o, fromPly: 5, toPly: 2 }).duration > 0);
});
test("répétition espacée : 1re réussite = 1 jour, échec = 10 minutes, boîte plafonnée à 5", async () => {
  const card = { id: "t", fen: START, solutions: ["e2e4"], pv: [], played: "e2e4", category: "blunder", hint: "", label: "", box: 1, due: 0 };
  await withStorage("analyse:deck", JSON.stringify([card]), () => {
    const t = Date.now(); review("t", true); const a = loadDeck()[0]; eq(a.box, 2); near(a.due - t, 86_400_000, 5000, "1 jour");
    review("t", false); const b = loadDeck()[0]; eq(b.box, 1); near(b.due - Date.now(), 600_000, 5000, "10 min");
    for (let i = 0; i < 9; i++) review("t", true); eq(loadDeck()[0].box, 5);
  });
});
test("paquet d'entraînement : les cartes empoisonnées sont rejetées, une boîte absurde est ramenée à 1 (à revoir bientôt)", async () => {
  await withStorage("analyse:deck", JSON.stringify([{ box: 9, solutions: ["zz"] }, { fen: START, solutions: ["e2e4"], box: 9, due: 0 }, 42, null]), () => {
    const d = loadDeck(); eq(d.length, 1); eq(d[0].box, 1);
  });
});

/* ───────── « À vous de jouer » : choix des moments ───────── */
const fakeGame = (colors) => ({ plies: colors.map((c, i) => ({ color: c, uci: `a${i + 1}a${i + 2}`, san: "x", fenBefore: START, moveNumber: i + 1 })) });
const fakeAnalysis = (cats, extra = {}) => ({
  plies: cats.map((category, i) => ({ category, bestUci: "h1h2", bestSan: "Th2", bestPvSan: [], explanations: [], tags: [], loss: 20, winBefore: 50, ...(extra[i] || {}) })),
  positions: cats.map(() => ({ lines: [{ ev: { cp: 100 }, pv: ["h1h2"] }, { ev: { cp: 90 }, pv: ["g1g2"] }] })),
});
test("moments : seulement les coups du joueur, dans l'ordre, avec une 2e solution équivalente", () => {
  const m = pickMoments(fakeGame(["w", "b", "w", "b", "w"]), fakeAnalysis(["blunder", "mistake", "brilliant", "blunder", "inaccuracy"]), "w");
  eq(m.map((x) => x.index), [0, 2, 4]); eq(m[0].kind, "fix"); eq(m[0].solutions, ["h1h2", "g1g2"]);
  ok(m[1].solutions.includes("a3a4"), "un coup brillant doit rester une solution acceptée");
});
test("moments : jamais plus que le maximum, les erreurs graves d'abord", () => {
  const g = fakeGame(Array(8).fill("w")); const a = fakeAnalysis(Array(8).fill("mistake"), Object.fromEntries([...Array(8)].map((_, i) => [i, { loss: 10 + i }])));
  const m = pickMoments(g, a, "w", 3); eq(m.length, 3); eq(m.map((x) => x.index), [5, 6, 7]);
});
test("moments : une position déjà décidée n'apprend rien, sauf un mat manqué", () => {
  const g = fakeGame(["w", "w"]); const a = fakeAnalysis(["blunder", "blunder"], { 0: { winBefore: 97 }, 1: { winBefore: 97, tags: ["mate-missed"] } });
  const m = pickMoments(g, a, "w"); eq(m.length, 1); eq(m[0].index, 1); ok(m[0].mateMissed);
});
test("moments : partie sans erreur → aucun moment (et pas d'erreur)", () => eq(pickMoments(fakeGame(["w", "b"]), fakeAnalysis(["best", "best"]), "w"), []));

/* ───────── export PGN annoté ───────── */
test("export PGN : se relit, garde le nombre de coups, annotations avec « } » neutralisées", () => {
  const game = parseGame("1. e4 e5 2. Nf3 *");
  const mk = (category, extra = {}) => ({ category, evalAfter: { cp: 20, mate: null }, bestSan: "d4", bestUci: "d2d4", explanations: [], ...extra });
  const analysis = { plies: [mk("best"), mk("blunder", { explanations: [{ motif: "x", text: "perd } la dame { " }] }), mk("best")], accuracy: { w: 90, b: 80 }, opening: null };
  const pgn = exportAnnotatedPgn(game, analysis);
  eq(parseGame(pgn).plies.length, 3); ok(pgn.includes("$4"), "NAG de gaffe absent");
});

/* ───────── contrastes de couleurs (accessibilité) ───────── */
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
test("contrastes : texte ≥ 4,5:1 et pastilles de catégorie ≥ 3:1 sur chacun des 10 styles × thèmes", () => {
  const root = document.documentElement; const saved = [root.dataset.style, root.dataset.theme]; const bad = [];
  try {
    for (const style of ["laiton", "aurore", "papier", "bordeaux", "ocean"]) for (const theme of ["dark", "light"]) {
      root.dataset.style = style; root.dataset.theme = theme; const cs = getComputedStyle(root); const v = (n) => cs.getPropertyValue(n).trim();
      const pairs = [["--text", "--bg", 4.5], ["--text", "--surface", 4.5], ["--text-muted", "--surface", 4.5], ["--accent", "--surface", 3]];
      for (const c of ["brilliant", "best", "excellent", "good", "inaccuracy", "mistake", "blunder", "book"]) pairs.push([`--mv-${c}`, "--surface", 3]);
      for (const [fg, bg, min] of pairs) { const r = contrast(v(fg), v(bg)); if (!(r >= min)) bad.push(`${style}/${theme} ${fg} sur ${bg} : ${r.toFixed(2)} (min ${min})`); }
    }
  } finally { root.dataset.style = saved[0]; root.dataset.theme = saved[1]; }
  ok(!bad.length, bad.join(" ; "));
});

/* ───────── application installable (PWA) et mode express ───────── */
test("service worker : installation, nettoyage des anciennes versions, hors ligne (banc d'essai)", async () => {
  const results = await new Promise((resolve, reject) => {
    const w = new Worker("sw-harness.js");
    const timer = setTimeout(() => reject(new Error("le banc d'essai ne répond pas")), 15000);
    w.onmessage = (e) => { clearTimeout(timer); w.terminate(); resolve(e.data); };
    w.onerror = (e) => { clearTimeout(timer); reject(new Error("erreur dans le worker : " + e.message)); };
  });
  const failed = results.filter((r) => !r.ok);
  ok(results.length >= 7 && !failed.length, failed.map((r) => `${r.name} (${r.detail})`).join(" ; ") || `seulement ${results.length} vérifications`);
});
test("manifeste PWA : nom, démarrage, icônes 192 et 512 réellement présentes (PNG)", async () => {
  const m = await (await fetch("/manifest.webmanifest")).json();
  eq(m.display, "standalone"); ok(m.name && m.short_name && m.start_url && m.theme_color);
  for (const size of ["192x192", "512x512"]) ok(m.icons.some((i) => i.sizes === size && i.type === "image/png"), "icône " + size);
  for (const icon of m.icons) {
    const bytes = new Uint8Array(await (await fetch("/" + icon.src)).arrayBuffer());
    eq([...bytes.slice(1, 4)], [80, 78, 71], icon.src + " n'est pas un PNG"); // « PNG »
  }
});
test("analyse express : une seule ligne par position, jamais de « coup unique », même résultat qu'en standard sur un mat", async () => {
  const { analyzeGame, DEPTHS } = await import("../js/core/analyzer.js");
  eq(DEPTHS.express, 8);
  const a = await analyzeGame(parseGame("1. f3 e5 2. g4 Qh4# 0-1"), { depthKey: "express" });
  ok(a.positions.every((p) => p.lines.length <= 1), "express : une seule ligne attendue");
  ok(!a.plies.some((p) => p.category === "great"), "express : pas de « coup unique »");
  eq(a.plies[2].category, "blunder"); eq(a.plies[3].category, "best");
});

/* ───────── traductions (fr / en / es) ───────── */
const I18N_MODULES = [
  "main", "core/analyzer", "core/classify", "core/engine", "core/evaluation", "core/game", "core/pgnExport", "core/tactics",
  "import/chesscom", "import/lichess", "render/board", "render/charts", "state/store",
  "stats/batchSelect", "stats/coach", "stats/eloEstimate", "stats/gameStats", "stats/profileStats",
  "three/hero", "three/pieces", "training/deck", "training/moments",
  "ui/analysis", "ui/boardInput", "ui/challenge", "ui/coach", "ui/home", "ui/profile", "ui/stats", "ui/training", "ui/video",
  "utils/boardThemes", "utils/dom", "utils/fonts", "utils/history", "utils/share", "utils/storage", "utils/validate",
  "video/recorder", "video/renderer", "video/timeline",
];
const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
const dictionaries = async () => ({ en: (await import("../js/i18n/en.js")).default, es: (await import("../js/i18n/es.js")).default });
/** Textes littéraux passés à t("…") ou t(`…`) dans un module. */
const literalsOf = (code) => [...code.matchAll(/\bt\(\s*("(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.)*`)/g)].map((m) => JSON.parse(m[1][0] === "`" ? JSON.stringify(m[1].slice(1, -1)) : m[1]));

test("traductions : chaque t(\"…\") du code a une traduction en anglais et en espagnol, mêmes {variables}", async () => {
  const dicts = await dictionaries();
  const missing = [];
  for (const m of I18N_MODULES) {
    const code = await (await fetch(`../js/${m}.js`)).text();
    for (const key of literalsOf(code)) {
      for (const [l, d] of Object.entries(dicts)) {
        if (!Object.hasOwn(d, key) || !d[key].trim()) missing.push(`${l} ← ${m} : ${key}`);
        else if (vars(d[key]) !== vars(key)) missing.push(`${l} variables ≠ ← ${m} : ${key}`);
      }
    }
  }
  ok(!missing.length, `${missing.length} manque(s) : ${missing.slice(0, 8).join(" | ")}`);
});

test("traductions : aucune entrée vide, aucun {variable} différent du français, en et es ont les mêmes clés", async () => {
  const { en, es } = await dictionaries();
  eq(Object.keys(en).sort(), Object.keys(es).sort());
  for (const d of [en, es]) for (const [k, v] of Object.entries(d)) { ok(typeof v === "string" && v.trim(), `vide : ${k}`); eq(vars(v), vars(k), k); }
});

test("traductions : tout le texte de index.html (nœuds, attributs, titre, description) est traduit", async () => {
  const { en, es } = await dictionaries();
  const doc = new DOMParser().parseFromString(await (await fetch("../index.html")).text(), "text/html");
  const norm = (s) => s.trim().replace(/\s+/g, " ");
  const keys = [...new Set([...domTexts(doc.body).map((x) => x.key), norm(doc.title), norm(doc.querySelector('meta[name="description"]').content)])];
  const missing = keys.filter((k) => !Object.hasOwn(en, k) || !Object.hasOwn(es, k));
  ok(!missing.length, `${missing.length} texte(s) HTML sans traduction : ${missing.slice(0, 6).join(" | ")}`);
});

test("traductions : t() remplace les {variables}, laisse le français intact et ne plante pas sur une clé inconnue", () => {
  eq(t("Texte jamais traduit {x}", { x: 3 }), "Texte jamais traduit 3");
  eq(t("Texte jamais traduit {x}"), "Texte jamais traduit {x}");
  eq(t("constructor"), "constructor");
  eq(t("__proto__"), "__proto__");
});

/* ───────── exécution ───────── */
const list = document.getElementById("list");
const failures = [];
let passed = 0;
for (const t of tests) {
  const li = document.createElement("li");
  try {
    await t.fn();
    passed++;
    li.className = "ok"; li.textContent = "✓ " + t.name;
  } catch (e) {
    failures.push({ name: t.name, error: String(e.message || e) });
    li.className = "ko"; li.textContent = "✗ " + t.name;
    const pre = document.createElement("pre"); pre.textContent = String(e.message || e); li.append(pre);
  }
  list.append(li);
}
const total = tests.length;
document.getElementById("summary").textContent = `${passed} / ${total} tests réussis` + (failures.length ? ` — ${failures.length} échec(s)` : " — tout est vert");
document.title = `${failures.length ? "ÉCHEC" : "OK"} ${passed}/${total}`;
window.__results = { passed, failed: failures.length, total, failures };
