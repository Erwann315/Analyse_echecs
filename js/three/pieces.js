/**
 * Pièces d'échecs 3D générées par le code — aucun modèle à télécharger.
 *
 * Une pièce « tournée » (pion, tour, fou, dame, roi) est un PROFIL 2D
 * qu'on fait tourner autour de l'axe vertical (LatheGeometry), exactement
 * comme un tourneur sur bois. Le cavalier, lui, n'a pas de symétrie de
 * révolution : sa tête est une silhouette 2D EXTRUDÉE (ExtrudeGeometry).
 */
import * as THREE from "../../vendor/three/three.module.js";

const SEGMENTS = 64;

/** Lisse un profil (liste de [rayon, hauteur]) en une courbe continue. */
function lathe(points, smooth = 80) {
  const curve = new THREE.SplineCurve(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const pts = curve.getPoints(smooth).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
  return new THREE.LatheGeometry(pts, SEGMENTS);
}

/* Socle commun : un pied mouluré. */
const BASE = [[0.0, 0], [0.46, 0], [0.47, 0.05], [0.44, 0.1], [0.4, 0.12], [0.41, 0.16], [0.34, 0.2]];

const PROFILES = {
  p: [...BASE, [0.26, 0.26], [0.18, 0.4], [0.14, 0.56], [0.22, 0.6], [0.22, 0.64], [0.13, 0.68], [0.2, 0.76], [0.23, 0.86], [0.19, 0.97], [0.1, 1.03], [0.0, 1.05]],
  r: [...BASE, [0.3, 0.28], [0.26, 0.5], [0.25, 0.8], [0.3, 0.86], [0.34, 0.9], [0.34, 1.12], [0.26, 1.12], [0.26, 1.06], [0.0, 1.06]],
  b: [...BASE, [0.28, 0.28], [0.18, 0.5], [0.14, 0.78], [0.26, 0.82], [0.26, 0.87], [0.15, 0.9], [0.24, 1.02], [0.25, 1.14], [0.19, 1.28], [0.1, 1.36], [0.07, 1.4], [0.1, 1.45], [0.06, 1.5], [0.0, 1.51]],
  q: [...BASE, [0.3, 0.3], [0.2, 0.6], [0.15, 1.0], [0.3, 1.06], [0.3, 1.11], [0.18, 1.15], [0.24, 1.3], [0.32, 1.46], [0.22, 1.5], [0.12, 1.56], [0.0, 1.58]],
  k: [...BASE, [0.31, 0.3], [0.21, 0.62], [0.16, 1.06], [0.31, 1.12], [0.31, 1.17], [0.19, 1.21], [0.26, 1.36], [0.31, 1.52], [0.2, 1.58], [0.0, 1.6]],
};

/** Silhouette de la tête du cavalier. */
function knightHead() {
  const s = new THREE.Shape();
  s.moveTo(-0.26, 0.0);
  s.lineTo(0.28, 0.0);
  s.quadraticCurveTo(0.3, 0.3, 0.1, 0.48);
  s.lineTo(0.34, 0.6);
  s.quadraticCurveTo(0.44, 0.72, 0.36, 0.82);
  s.lineTo(0.08, 1.0);
  s.lineTo(0.02, 1.1);
  s.lineTo(-0.06, 1.0);
  s.quadraticCurveTo(-0.34, 0.84, -0.3, 0.4);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.24, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 4, curveSegments: 24 });
  g.translate(0, 0, -0.12);
  return g;
}

/** Cache : chaque géométrie n'est construite qu'une fois. */
const cache = new Map();

/**
 * Construit une pièce.
 * @param {"p"|"n"|"b"|"r"|"q"|"k"} type
 * @param {THREE.Material} material
 */
export function makePiece(type, material) {
  const group = new THREE.Group();
  const add = (geo, pos = [0, 0, 0], rot = [0, 0, 0]) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  };
  const geo = (key, build) => {
    if (!cache.has(key)) cache.set(key, build());
    return cache.get(key);
  };

  if (type === "n") {
    add(geo("n-base", () => lathe([...BASE, [0.3, 0.3], [0.0, 0.3]])));
    add(geo("n-head", knightHead), [0, 0.26, 0]);
  } else {
    add(geo(type, () => lathe(PROFILES[type])));
  }

  if (type === "k") {
    add(geo("k-v", () => new THREE.BoxGeometry(0.07, 0.3, 0.07)), [0, 1.72, 0]);
    add(geo("k-h", () => new THREE.BoxGeometry(0.22, 0.07, 0.07)), [0, 1.76, 0]);
  }
  if (type === "q") {
    const ball = geo("q-ball", () => new THREE.SphereGeometry(0.045, 16, 12));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      add(ball, [Math.cos(a) * 0.3, 1.49, Math.sin(a) * 0.3]);
    }
    add(geo("q-top", () => new THREE.SphereGeometry(0.07, 20, 16)), [0, 1.64, 0]);
  }
  if (type === "r") {
    const merlon = geo("r-merlon", () => new THREE.BoxGeometry(0.13, 0.1, 0.09));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      add(merlon, [Math.cos(a) * 0.29, 1.17, Math.sin(a) * 0.29], [0, -a, 0]);
    }
  }
  return group;
}
