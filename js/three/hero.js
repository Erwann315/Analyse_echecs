/**
 * Héros 3D de l'accueil : un ÉCHIQUIER COMPLET (8×8 cases, 32 pièces en laiton
 * et en ébène) qui rejoue en boucle les premiers coups d'une partie, sous une
 * lumière rasante, avec une légère parallaxe au pointeur.
 * À la fin de chaque ouverture, les pièces FONDENT en métal liquide : une nappe
 * de laiton recouvre le plateau, puis les pièces en ressortent en position de
 * départ (c'est aussi ainsi que la scène apparaît).
 *
 * La fonte est calculée dans le shader des pièces (aucune géométrie recalculée
 * par le processeur). La nappe est un plan dont la hauteur est une somme de
 * « gouttes » centrées sur les pièces, plus des vagues ; elle est masquée quand
 * elle dort sous le plateau.
 *
 * Budget de performance :
 *  - Three.js n'est chargé qu'APRÈS l'affichage de la page (import dynamique).
 *  - Densité de pixels plafonnée à 1,5 ; 30 images/s maximum.
 *  - Rendu en PAUSE quand : l'onglet est caché, le héros sort de l'écran,
 *    on quitte l'accueil, ou Stockfish calcule (le processeur lui revient).
 *  - prefers-reduced-motion : une seule image fixe, aucun mouvement.
 */
import * as THREE from "../../vendor/three/three.module.js";
import { makePiece } from "./pieces.js";
import { store } from "../state/store.js";

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Coups rejoués en boucle (début d'une partie italienne). */
const OPENING = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6"];
const FORM = 2.0; // s : les pièces sortent du métal liquide
const MOVE_START = FORM + 0.8; // s avant le 1er coup
const MOVE_EVERY = 1.5; // s entre deux coups
const MOVE_DUR = 0.9; // durée d'un coup
const HOLD = 1.8; // pause avant la fonte
const MELT_AT = MOVE_START + OPENING.length * MOVE_EVERY + HOLD;
const MELT_DUR = 1.8; // durée de la fonte
const CYCLE = MELT_AT + MELT_DUR + 0.4;

const smooth = (a, b, x) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/* ── Fonte des pièces (shader) ──
   Calculée dans le repère du PLATEAU (qui tourne) : uToBoard / uFromBoard font l'aller-retour.
   Les pièces ne sont que déplacées et tournées, donc l'inverse de mat3(modelMatrix) est sa transposée. */
const MELT_HEAD = `
uniform float uMelt;
uniform float uTime;
uniform mat4 uToBoard;
uniform mat4 uFromBoard;
float meltHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// Position (repère du plateau) → position fondue. sk = (écrasement vertical, étalement horizontal).
vec3 meltPos(vec3 bp, out vec2 sk) {
  vec2 c = floor(bp.xz) + 0.5; // centre de la case de la pièce
  float m = clamp((uMelt - meltHash(c) * 0.35) / 0.65, 0.0, 1.0);
  m = m * m * (3.0 - 2.0 * m);
  float h = clamp(bp.y / 1.8, 0.0, 1.0);
  float s = mix(1.0, 0.035, m);
  float k = 1.0 + m * (1.3 + 1.1 * (1.0 - h));
  float ang = atan(bp.z - c.y, bp.x - c.x);
  k *= 1.0 + m * 0.2 * (0.5 * sin(ang * 5.0 + uTime * 1.7 + c.x * 3.1) + 0.5 * sin(ang * 3.0 - uTime * 1.1 + c.y * 2.3));
  vec3 r = bp;
  r.y = bp.y * s + m * (1.0 - m) * 0.14 * sin(bp.y * 8.0 + uTime * 3.0);
  r.xz = c + (bp.xz - c) * k;
  sk = vec2(s, k);
  return r;
}
`;
const MELT_POS = `
if (uMelt > 0.0) {
  vec3 bp = (uToBoard * modelMatrix * vec4(transformed, 1.0)).xyz;
  vec2 sk;
  vec3 dWorld = mat3(uFromBoard) * (meltPos(bp, sk) - bp);
  transformed += transpose(mat3(modelMatrix)) * dWorld;
}
`;
const MELT_NORMAL = `
if (uMelt > 0.0) {
  vec3 bp0 = (uToBoard * modelMatrix * vec4(position, 1.0)).xyz;
  vec2 sk0;
  meltPos(bp0, sk0);
  vec3 nb = transpose(mat3(uFromBoard)) * (mat3(modelMatrix) * objectNormal);
  nb = normalize(vec3(nb.x / sk0.y, nb.y / max(sk0.x, 0.05), nb.z / sk0.y));
  objectNormal = transpose(mat3(modelMatrix)) * (mat3(uFromBoard) * nb);
}
`;
function patchMelt(material, uniforms, withNormal) {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    let vs = MELT_HEAD + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n" + MELT_POS);
    if (withNormal) vs = vs.replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\n" + MELT_NORMAL);
    sh.vertexShader = vs;
  };
  material.customProgramCacheKey = () => (withNormal ? "melt-n" : "melt-d");
  return material;
}

/* ── Nappe de métal liquide : gouttes sur les pièces + vagues ── */
const SHEET_HEAD = `
uniform vec2 uBlobs[32];
uniform float uA;   // hauteur des gouttes (pièces fondues)
uniform float uSea; // niveau général de la nappe
uniform float uTime;
float sheetHeight(vec2 p) {
  float a = 0.0;
  for (int i = 0; i < 32; i++) { vec2 d = p - uBlobs[i]; a += exp(-dot(d, d) * 2.0); }
  float wave = sin(p.x * 3.1 + uTime * 1.3) + sin(p.y * 2.7 - uTime * 1.1) + 0.5 * sin((p.x + p.y) * 4.3 + uTime * 2.0);
  return -0.14 + uSea * 0.26 + 0.17 * uA * min(a, 1.6) + (0.012 + 0.022 * uSea) * wave * max(uSea, 0.35 * uA);
}
`;

/** Petit « studio photo » pour les reflets métalliques, généré à la volée (pas de HDR à télécharger). */
function studioEnvironment(renderer) {
  const scene = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshBasicMaterial({ color: 0x1a1c20, side: THREE.BackSide }));
  scene.add(room);
  const panel = (w, h, pos, intensity) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(intensity, intensity, intensity) }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  panel(6, 2, [0, 4.8, 0], 3.0); // plafonnier
  panel(2, 5, [-4.8, 1, 1], 1.6); // boîte à lumière gauche
  panel(3, 3, [4.8, 0.5, -1], 0.7); // réflecteur droit
  panel(9, 3, [0, 2.2, -4.8], 1.6); // fond : les surfaces presque à plat (la nappe) le reflètent
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(scene, 0.04).texture;
  pmrem.dispose();
  return env;
}

/**
 * Damier 8×8 pour le dessus de l'échiquier. Dans la texture, la 1re ligne du
 * canvas est la 8e rangée (côté noir) : a8 est claire, a1 est sombre — comme
 * sur un vrai échiquier.
 */
function checkerTexture(light, dark) {
  const c = document.createElement("canvas");
  c.width = c.height = 1024;
  const g = c.getContext("2d");
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    g.fillStyle = (x + y) % 2 ? dark : light;
    g.fillRect(x * 128, y * 128, 128, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Case « e4 » → position 3D (centre de la case ; les Blancs sont du côté de la caméra, z > 0). */
const squarePos = (sq) => new THREE.Vector3("abcdefgh".indexOf(sq[0]) - 3.5, 0, 3.5 - (Number(sq[1]) - 1));

/**
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<boolean>} false si WebGL indisponible
 */
export async function startHero(canvas, { reducedMotion = false } = {}) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  } catch {
    return false;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.environment = studioEnvironment(renderer);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);

  // Lumières : une rasante (clé) qui porte les ombres, un contre-jour teinté.
  const key = new THREE.DirectionalLight(0xfff1dc, 2.4);
  key.position.set(-6, 11, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = key.shadow.camera.bottom = -6.5;
  key.shadow.camera.right = key.shadow.camera.top = 6.5;
  key.shadow.camera.far = 40;
  key.shadow.radius = 4;
  key.shadow.bias = -0.0004;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x7fa7c9, 1.4);
  rim.position.set(6, 4, -8);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x222222, 0.25));

  // Matériaux (teintés par le thème courant)
  const M = { uMelt: { value: 0 }, uTime: { value: 0 }, uToBoard: { value: new THREE.Matrix4() }, uFromBoard: { value: new THREE.Matrix4() } };
  const brass = patchMelt(new THREE.MeshPhysicalMaterial({ metalness: 1, roughness: 0.3, clearcoat: 0.4, clearcoatRoughness: 0.2 }), M, true);
  const ebony = patchMelt(new THREE.MeshPhysicalMaterial({ color: 0x15171b, metalness: 0.1, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08 }), M, true);
  const meltDepth = patchMelt(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), M, false);
  const sheetMat = new THREE.MeshPhysicalMaterial({ metalness: 1, roughness: 0.14, clearcoat: 0.6, clearcoatRoughness: 0.1 });
  const boardMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 });
  const edgeMat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.6 });

  const applyTheme = () => {
    brass.color.set(css("--accent") || "#D4A55A");
    // La nappe garde un métal clair et brillant, même quand l'accent du thème est foncé (thèmes clairs).
    const hsl = brass.color.getHSL({});
    sheetMat.color.setHSL(hsl.h, Math.max(hsl.s, 0.45), Math.max(hsl.l, 0.58));
    rim.color.set(css("--accent-2") || "#7FA7C9");
    boardMat.map?.dispose();
    boardMat.map = checkerTexture(css("--sq-light") || "#E9DFC9", css("--sq-dark") || "#8C6E4E");
    boardMat.needsUpdate = true;
    edgeMat.color.set(css("--surface-2") || "#1D232C");
  };
  applyTheme();

  // Échiquier : 8×8 cases, entouré d'un cadre
  const world = new THREE.Group();
  scene.add(world);
  const top = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 8), [edgeMat, edgeMat, boardMat, edgeMat, edgeMat, edgeMat]);
  top.position.y = -0.1;
  top.receiveShadow = true;
  world.add(top);
  const border = new THREE.Mesh(new THREE.BoxGeometry(8.7, 0.32, 8.7), edgeMat);
  border.position.y = -0.22;
  border.receiveShadow = true;
  world.add(border);

  // Les 32 pièces, en position de départ.
  const BACK = ["r", "n", "b", "q", "k", "b", "n", "r"];
  /** @type {Map<string, {obj: THREE.Object3D, home: THREE.Vector3}>} case de départ → pièce */
  const pieces = new Map();
  for (let f = 0; f < 8; f++) {
    const file = "abcdefgh"[f];
    for (const [rank, type, white] of [[1, BACK[f], true], [2, "p", true], [7, "p", false], [8, BACK[f], false]]) {
      const sq = file + rank;
      const obj = makePiece(type, white ? brass : ebony);
      const home = squarePos(sq);
      obj.position.copy(home);
      // Les cavaliers regardent vers le camp adverse.
      if (type === "n") obj.rotation.y = white ? Math.PI / 2 : -Math.PI / 2;
      obj.traverse((m) => {
        if (m.isMesh) {
          m.customDepthMaterial = meltDepth; // l'ombre fond avec la pièce
          m.frustumCulled = false; // la fonte déborde de la boîte englobante d'origine
        }
      });
      world.add(obj);
      pieces.set(sq, { obj, home });
    }
  }

  // Trajectoires des pièces qui bougent dans l'ouverture : case de départ → { début, arrivée }.
  const movers = OPENING.map((uci, k) => ({
    piece: pieces.get(uci.slice(0, 2)),
    from: squarePos(uci.slice(0, 2)),
    to: squarePos(uci.slice(2, 4)),
    start: MOVE_START + k * MOVE_EVERY,
    jumps: /^(b1|g1|b8|g8)/.test(uci), // les cavaliers « sautent » plus haut
  }));

  // Nappe de laiton liquide, dans le repère du plateau.
  const blobs = [...pieces.values()].map(() => new THREE.Vector2());
  const S = { uBlobs: { value: blobs }, uA: { value: 0 }, uSea: { value: 0 }, uTime: M.uTime };
  sheetMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, S);
    sh.vertexShader = SHEET_HEAD + sh.vertexShader
      .replace("#include <beginnormal_vertex>", `
        float e = 0.05;
        vec2 q = position.xz;
        float hx = sheetHeight(q + vec2(e, 0.0)) - sheetHeight(q - vec2(e, 0.0));
        float hz = sheetHeight(q + vec2(0.0, e)) - sheetHeight(q - vec2(0.0, e));
        vec3 objectNormal = normalize(vec3(-hx, 2.0 * e, -hz));`)
      .replace("#include <begin_vertex>", "vec3 transformed = vec3(position.x, sheetHeight(position.xz), position.z);");
  };
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 8.5, 110, 110).rotateX(-Math.PI / 2), sheetMat);
  sheet.receiveShadow = true;
  sheet.frustumCulled = false;
  sheet.visible = false;
  world.add(sheet);

  /**
   * Place les pièces et règle la fonte selon le temps `t` (secondes) dans le cycle :
   * sortie du métal → ouverture → fonte (les pièces fondent là où elles sont ;
   * au cycle suivant elles ressortent de la nappe en position de départ).
   */
  const pose = (t) => {
    const c = t % CYCLE;
    for (const m of movers) {
      const k = Math.min(1, Math.max(0, (c - m.start) / MOVE_DUR));
      const e = k * k * (3 - 2 * k); // adoucissement
      m.piece.obj.position.lerpVectors(m.from, m.to, e);
      m.piece.obj.position.y = Math.sin(Math.PI * k) * (m.jumps ? 0.9 : 0.35); // la pièce se soulève pendant son déplacement
    }
    const melt = c < FORM ? 1 - smooth(0, FORM, c) : smooth(MELT_AT, MELT_AT + MELT_DUR, c);
    M.uMelt.value = melt;
    M.uTime.value = t;
    S.uA.value = smooth(0.15, 0.8, melt);
    S.uSea.value = smooth(0.55, 1, melt);
    sheet.visible = melt > 0.01;
    for (const { obj } of pieces.values()) obj.visible = melt < 0.98; // entièrement fondues : sous la nappe
    let i = 0;
    for (const { obj } of pieces.values()) blobs[i++].set(obj.position.x, obj.position.z);
  };

  /** Repère du plateau pour le shader de fonte (le plateau tourne et flotte). */
  const syncBoard = () => {
    world.updateMatrixWorld();
    M.uFromBoard.value.copy(world.matrixWorld);
    M.uToBoard.value.copy(world.matrixWorld).invert();
  };

  // ── Boucle de rendu sous contraintes ──
  let visible = true, onScreen = true, onHome = true, busy = false;
  let running = false, last = 0;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const t0 = performance.now();

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Cadrage : tout l'échiquier doit tenir, quelle que soit la forme du cadre.
    // Demi-largeur max ≈ 5,9 (diagonale du plateau en rotation, avec marge) et demi-hauteur ≈ 4,7
    // (profondeur du plateau vue en perspective + hauteur des pièces) : on recule jusqu'à ce que les DEUX rentrent.
    const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const dist = Math.min(40, Math.max(13, 5.9 / (halfTan * camera.aspect), 4.7 / halfTan));
    camera.position.set(0, dist * 0.52, dist);
    camera.lookAt(0, 0.4, 0);
    camera.updateProjectionMatrix();
    renderOnce();
  };

  function frame(now) {
    if (!shouldRun()) {
      running = false;
      return;
    }
    requestAnimationFrame(frame);
    if (now - last < 1000 / 30) return; // plafond 30 i/s
    last = now;
    const t = (now - t0) / 1000;
    pointer.x += (pointer.tx - pointer.x) * 0.06;
    pointer.y += (pointer.ty - pointer.y) * 0.06;
    world.rotation.y = -0.55 + Math.sin(t * 0.12) * 0.25 + pointer.x * 0.12;
    world.rotation.x = pointer.y * 0.05;
    world.position.y = Math.sin(t * 0.8) * 0.05;
    pose(t);
    syncBoard();
    renderer.render(scene, camera);
  }
  const shouldRun = () => !reducedMotion && visible && onScreen && onHome && !busy;
  const kick = () => {
    if (!running && shouldRun()) {
      running = true;
      requestAnimationFrame(frame);
    }
  };
  function renderOnce() {
    world.rotation.y = -0.55;
    syncBoard();
    renderer.render(scene, camera);
  }

  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    kick();
  }).observe(canvas);
  document.addEventListener("visibilitychange", () => {
    visible = !document.hidden;
    kick();
  });
  document.addEventListener("analyse:route", (e) => {
    onHome = e.detail === "accueil";
    if (onHome) resize();
    kick();
  });
  window.addEventListener("pointermove", (e) => {
    pointer.tx = (e.clientX / innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / innerHeight) * 2 - 1;
  }, { passive: true });
  store.on((state, changed) => {
    if (changed.includes("engine")) {
      busy = state.engine.busy;
      kick();
    }
    if (changed.includes("settings")) requestAnimationFrame(() => { applyTheme(); renderOnce(); });
  });

  resize();
  renderOnce();
  kick();
  return true;
}
