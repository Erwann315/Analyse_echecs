/**
 * Export vidéo avec MediaRecorder (Chrome, Edge, Firefox, Safari).
 *
 * Fonctionnement : on « joue » le montage en temps réel dans un canvas
 * caché, et le navigateur enregistre ce canvas (+ les sons des coups).
 *  - MP4 (H.264) si le navigateur sait l'enregistrer (Chrome/Edge ≥ 126, Safari),
 *    sinon WebM (Firefox).
 *  - L'onglet doit rester VISIBLE : un onglet caché met l'animation en pause.
 */
import { drawFrame } from "./renderer.js";
import { t } from "../i18n/index.js";

const MAX_SECONDS = 600; // au-delà, les morceaux enregistrés en mémoire se compteraient en gigaoctets
const CANDIDATES = [
  ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "mp4"],
  ["video/mp4", "mp4"],
  ["video/webm;codecs=vp9,opus", "webm"],
  ["video/webm;codecs=vp8,opus", "webm"],
  ["video/webm", "webm"],
];

export function pickFormat() {
  if (!("MediaRecorder" in window)) return null;
  const hit = CANDIDATES.find(([m]) => MediaRecorder.isTypeSupported(m));
  return hit ? { mime: hit[0], ext: hit[1] } : null;
}

/** Petit « clac » de pièce synthétisé (aucun fichier audio). */
function moveSound(actx, dest, capture) {
  const t = actx.currentTime;
  const len = 0.09;
  const buf = actx.createBuffer(1, Math.floor(actx.sampleRate * len), actx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 6);
  const src = actx.createBufferSource();
  src.buffer = buf;
  const filter = actx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = capture ? 900 : 1500;
  filter.Q.value = 1.2;
  const gain = actx.createGain();
  gain.gain.value = capture ? 1.4 : 0.9;
  src.connect(filter).connect(gain).connect(dest);
  src.start(t);
}

/**
 * Enregistre le montage.
 * @param {{game:any, analysis:any, timeline:any, options:any, palette:any}} scene
 * @param {{width:number, height:number, fps?:number, sound?:boolean, signal?:AbortSignal, onProgress?:(r:number)=>void, preview?:HTMLCanvasElement}} opts
 * @returns {Promise<{blob: Blob, ext: string}>}
 */
export async function recordVideo(scene, { width, height, fps = 30, sound = true, signal, onProgress, preview }) {
  const fmt = pickFormat();
  if (!fmt) throw new Error(t("Votre navigateur ne sait pas enregistrer de vidéo (MediaRecorder indisponible)."));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const pctx = preview?.getContext("2d");

  const stream = canvas.captureStream(fps);
  let actx = null;
  let dest = null;
  if (sound) {
    actx = new AudioContext();
    dest = actx.createMediaStreamDestination();
    for (const track of dest.stream.getAudioTracks()) stream.addTrack(track);
  }
  const rec = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: Math.round(width * height * fps * 0.12) });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));

  const duration = scene.timeline.duration;
  if (duration > MAX_SECONDS) throw new Error(t("Vidéo trop longue (10 minutes maximum) : réduisez la plage de coups ou la durée par coup."));
  const moveStarts = scene.timeline.segs.filter((s) => s.kind === "move");
  let nextSound = 0;

  drawFrame(ctx, 0, scene);
  rec.start(250);
  const t0 = performance.now();

  await new Promise((resolve, reject) => {
    const stopWith = (err) => {
      if (rec.state !== "inactive") rec.stop();
      reject(err);
    };
    const tick = () => {
      if (signal?.aborted) return stopWith(new DOMException(t("Export annulé."), "AbortError"));
      // Un onglet caché met l'animation en pause : la vidéo aurait un trou. On arrête proprement.
      if (document.hidden) return stopWith(new Error(t("Export interrompu : l'onglet est passé en arrière-plan. Gardez-le visible pendant l'export.")));
      try {
        const sec = (performance.now() - t0) / 1000;
        drawFrame(ctx, Math.min(sec, duration), scene);
        if (pctx) pctx.drawImage(canvas, 0, 0, preview.width, preview.height);
        while (sound && nextSound < moveStarts.length && moveStarts[nextSound].start <= sec) {
          moveSound(actx, dest, Boolean(scene.game.plies[moveStarts[nextSound].ply].captured));
          nextSound++;
        }
        onProgress?.(Math.min(1, sec / duration));
        if (sec >= duration + 0.3) return resolve();
        requestAnimationFrame(tick);
      } catch (e) {
        stopWith(e); // une erreur de dessin ne doit pas laisser l'export figé
      }
    };
    requestAnimationFrame(tick);
  }).finally(async () => {
    if (rec.state !== "inactive") rec.stop();
    await stopped;
    stream.getTracks().forEach((tr) => tr.stop());
    actx?.close();
  });

  return { blob: new Blob(chunks, { type: fmt.mime.split(";")[0] }), ext: fmt.ext };
}
