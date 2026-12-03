/**
 * Héros 3D de l'accueil : un ÉCHIQUIER COMPLET (8×8 cases, 32 pièces en laiton
 * et en ébène) qui rejoue en boucle les premiers coups d'une partie, sous une
 * lumière rasante, avec une légère parallaxe au pointeur.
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
const MOVE_START = 1.6; // s avant le 1er coup
const MOVE_EVERY = 1.5; // s entre deux coups
const MOVE_DUR = 0.9; // durée d'un coup
const RESET_DUR = 1.2; // durée du retour à la position de départ
const HOLD = 1.8; // pause avant le retour
const CYCLE = MOVE_START + OPENING.length * MOVE_EVERY + HOLD + RESET_DUR + 1.2;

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
  const brass = new THREE.MeshPhysicalMaterial({ metalness: 1, roughness: 0.3, clearcoat: 0.4, clearcoatRoughness: 0.2 });
  const ebony = new THREE.MeshPhysicalMaterial({ color: 0x15171b, metalness: 0.1, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08 });
  const boardMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 });
  const edgeMat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.6 });

  const applyTheme = () => {
    brass.color.set(css("--accent") || "#D4A55A");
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
  const resetAt = MOVE_START + OPENING.length * MOVE_EVERY + HOLD;

  /** Place les pièces selon le temps `t` (secondes) dans le cycle d'animation. */
  const pose = (t) => {
    const c = t % CYCLE;
    for (const m of movers) {
      const p = m.piece.obj.position;
      if (c < resetAt) {
        const k = Math.min(1, Math.max(0, (c - m.start) / MOVE_DUR));
        const e = k * k * (3 - 2 * k); // adoucissement
        p.lerpVectors(m.from, m.to, e);
        p.y = Math.sin(Math.PI * k) * (m.jumps ? 0.9 : 0.35); // la pièce se soulève pendant son déplacement
      } else {
        const k = Math.min(1, (c - resetAt) / RESET_DUR);
        const e = k * k * (3 - 2 * k);
        p.lerpVectors(m.to, m.from, e);
        p.y = Math.sin(Math.PI * k) * 0.35;
      }
    }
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
