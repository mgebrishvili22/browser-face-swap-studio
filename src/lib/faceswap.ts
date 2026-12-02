// @ts-nocheck -- hot numeric loops; indices are guaranteed by the 468-point mesh
// Browser-only face swap engine: on-device MediaPipe landmarks + triangle warping + color match + feathered blend.
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { createVideoClock, sharpenFace } from "./video-settings";
import { adjustFacePixels, DEFAULT_FACE_APPEARANCE, type FaceAppearance } from "./face-appearance";

type Pt = { x: number; y: number };
export const OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148,
  176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

let imgLm: FaceLandmarker | null = null;
let vidLm: FaceLandmarker | null = null;

async function create(mode: "IMAGE" | "VIDEO") {
  const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
  const fs = await FilesetResolver.forVisionTasks(WASM);
  const opts = (delegate: "GPU" | "CPU") => ({
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: mode,
    numFaces: 4,
    minFaceDetectionConfidence: 0.3,
    minFacePresenceConfidence: 0.3,
    minTrackingConfidence: 0.3,
  });
  try {
    return await FaceLandmarker.createFromOptions(fs, opts("GPU"));
  } catch {
    return await FaceLandmarker.createFromOptions(fs, opts("CPU"));
  }
}
export async function getImageLandmarker() {
  return (imgLm ??= await create("IMAGE"));
}
export async function getVideoLandmarker() {
  return (vidLm ??= await create("VIDEO"));
}
const nextVideoTimestamp = createVideoClock();
export function detectVideoFaces(
  lm: FaceLandmarker,
  image: Parameters<FaceLandmarker["detectForVideo"]>[0],
  timestamp: number,
) {
  return lm.detectForVideo(image, nextVideoTimestamp(timestamp));
}

export type SourceFace = { canvas: HTMLCanvasElement; pts: Pt[]; tris: Uint32Array | number[] };

export async function prepareSource(img: HTMLImageElement): Promise<SourceFace | null> {
  const lm = await getImageLandmarker();
  const res = lm.detect(img);
  if (!res.faceLandmarks.length) return null;
  const w = img.naturalWidth,
    h = img.naturalHeight;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(img, 0, 0);
  const pts = res.faceLandmarks[0].slice(0, 468).map((p) => ({ x: p.x * w, y: p.y * h }));
  const { default: Delaunator } = await import("delaunator");
  const d = Delaunator.from(
    pts,
    (p) => p.x,
    (p) => p.y,
  );
  // keep only triangles inside the face oval
  const ovalPoly = OVAL.map((i) => pts[i]);
  const tris: number[] = [];
  for (let i = 0; i < d.triangles.length; i += 3) {
    const a = pts[d.triangles[i]],
      b = pts[d.triangles[i + 1]],
      cc = pts[d.triangles[i + 2]];
    const cx = (a.x + b.x + cc.x) / 3,
      cy = (a.y + b.y + cc.y) / 3;
    if (inPoly(cx, cy, ovalPoly)) tris.push(d.triangles[i], d.triangles[i + 1], d.triangles[i + 2]);
  }
  return { canvas: c, pts, tris };
}

function inPoly(x: number, y: number, poly: Pt[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const faceC = typeof document !== "undefined" ? document.createElement("canvas") : null;
const maskC = typeof document !== "undefined" ? document.createElement("canvas") : null;
const blurC = typeof document !== "undefined" ? document.createElement("canvas") : null;

/** Temporal landmark smoothing for video: removes jitter while following fast motion. */
export function createSmoother() {
  // MediaPipe occasionally drops a frame (motion blur, profile, partial occlusion). Holding
  // the last face briefly is better than blinking the swap off; predicting the last measured
  // motion keeps the held mesh attached to the face instead of freezing in place.
  const HOLD_FRAMES = 15;
  const PREDICT_FRAMES = 4;
  const MAX_STEP = 0.03;
  const DAMPING = 0.86;

  let prev: { x: number; y: number }[][] = [];
  let rawPrev: { x: number; y: number }[][] = [];
  let vel: { x: number; y: number }[][] = [];
  let missed = 0;

  return (faces: { x: number; y: number }[][]) => {
    if (!faces.length) {
      if (!prev.length) return prev;
      missed++;
      if (missed > HOLD_FRAMES) {
        prev = [];
        rawPrev = [];
        vel = [];
        missed = 0;
        return prev;
      }
      prev = prev.map((face, fi) => {
        const v = vel[fi];
        // Predict only briefly; after that the held mesh would drift off the real face.
        if (missed > PREDICT_FRAMES || !v || v.length !== face.length) {
          return face.map((p) => ({ x: p.x, y: p.y }));
        }
        return face.map((p, i) => ({ x: p.x + v[i].x, y: p.y + v[i].y }));
      });
      vel = vel.map((face) => face.map((p) => ({ x: p.x * DAMPING, y: p.y * DAMPING })));
      return prev;
    }

    missed = 0;
    // Keep face order stable: match each previous face to the nearest new face.
    if (prev.length > 1 && faces.length > 1) {
      const c = (f) => f[1];
      const pool = faces.slice();
      const ordered = [];
      for (const p of prev) {
        if (!pool.length) break;
        let bi = 0,
          bd = Infinity;
        pool.forEach((f, i) => {
          const d = Math.hypot(c(f).x - c(p).x, c(f).y - c(p).y);
          if (d < bd) {
            bd = d;
            bi = i;
          }
        });
        ordered.push(pool.splice(bi, 1)[0]);
      }
      faces = ordered.concat(pool);
    }

    const outF = faces.map((f, fi) => {
      const p = prev[fi];
      const rp = rawPrev[fi];
      const nextVel = f.map((q, i) => {
        if (!rp || rp.length !== f.length) return { x: 0, y: 0 };
        const dx = q.x - rp[i].x,
          dy = q.y - rp[i].y;
        return {
          x: Math.max(-MAX_STEP, Math.min(MAX_STEP, dx)),
          y: Math.max(-MAX_STEP, Math.min(MAX_STEP, dy)),
        };
      });
      vel[fi] = nextVel;
      if (!p || p.length !== f.length) return f.map((q) => ({ x: q.x, y: q.y }));
      let motion = 0;
      for (let i = 0; i < f.length; i += 20)
        motion += Math.abs(f[i].x - p[i].x) + Math.abs(f[i].y - p[i].y);
      motion /= Math.ceil(f.length / 20);
      const a = Math.min(1, 0.35 + motion * 120);
      return f.map((q, i) => ({ x: p[i].x + (q.x - p[i].x) * a, y: p[i].y + (q.y - p[i].y) * a }));
    });
    rawPrev = faces.map((f) => f.map((q) => ({ x: q.x, y: q.y })));
    prev = outF;
    return outF;
  };
}

function drawTri(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, s: Pt[], d: Pt[]) {
  // expand destination triangle a bit to hide seams
  const cx = (d[0].x + d[1].x + d[2].x) / 3,
    cy = (d[0].y + d[1].y + d[2].y) / 3;
  ctx.save();
  ctx.beginPath();
  d.forEach((p, i) => {
    const dx = p.x - cx,
      dy = p.y - cy,
      l = Math.hypot(dx, dy) || 1;
    const x = p.x + (dx / l) * 0.8,
      y = p.y + (dy / l) * 0.8;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.closePath();
  ctx.clip();
  const [s0, s1, s2] = s,
    [d0, d1, d2] = d;
  const den = (s1.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s1.y - s0.y);
  if (Math.abs(den) < 1e-6) {
    ctx.restore();
    return;
  }
  const a = ((d1.x - d0.x) * (s2.y - s0.y) - (d2.x - d0.x) * (s1.y - s0.y)) / den;
  const b = ((d1.y - d0.y) * (s2.y - s0.y) - (d2.y - d0.y) * (s1.y - s0.y)) / den;
  const c = ((d2.x - d0.x) * (s1.x - s0.x) - (d1.x - d0.x) * (s2.x - s0.x)) / den;
  const dd = ((d2.y - d0.y) * (s1.x - s0.x) - (d1.y - d0.y) * (s2.x - s0.x)) / den;
  const e = d0.x - a * s0.x - c * s0.y;
  const f = d0.y - b * s0.x - dd * s0.y;
  ctx.setTransform(a, b, c, dd, e, f);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/** Swap the source face onto every face found in `out` (which already contains the target frame). */
export function swapFaces(
  out: CanvasRenderingContext2D,
  src: SourceFace,
  faces: { x: number; y: number }[][],
  opts: { blend: number; feather: number; appearance?: FaceAppearance },
) {
  const appearance = opts.appearance ?? DEFAULT_FACE_APPEARANCE;
  const W = out.canvas.width,
    H = out.canvas.height;
  if (!faceC || !maskC) return;
  for (const lms of faces) {
    const dst = lms.slice(0, 468).map((p) => ({ x: p.x * W, y: p.y * H }));
    let minX = W,
      minY = H,
      maxX = 0,
      maxY = 0;
    for (const i of OVAL) {
      const p = dst[i];
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const pad = 4;
    const bx = Math.max(0, Math.floor(minX - pad)),
      by = Math.max(0, Math.floor(minY - pad));
    const bw = Math.min(W, Math.ceil(maxX + pad)) - bx,
      bh = Math.min(H, Math.ceil(maxY + pad)) - by;
    if (bw < 8 || bh < 8) continue;

    faceC.width = bw;
    faceC.height = bh;
    const fc = faceC.getContext("2d", { willReadFrequently: true })!;
    fc.imageSmoothingQuality = "high";
    const local = dst.map((p) => ({ x: p.x - bx, y: p.y - by }));
    const t = src.tris;
    for (let i = 0; i < t.length; i += 3) {
      drawTri(
        fc,
        src.canvas,
        [src.pts[t[i]], src.pts[t[i + 1]], src.pts[t[i + 2]]],
        [local[t[i]], local[t[i + 1]], local[t[i + 2]]],
      );
    }
    fc.setTransform(1, 0, 0, 1, 0, 0);

    // color match (mean/std per channel) to the target region
    const fd = fc.getImageData(0, 0, bw, bh);
    const td = out.getImageData(bx, by, bw, bh);
    const sm = [0, 0, 0],
      ss = [0, 0, 0],
      tm = [0, 0, 0],
      ts = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < fd.data.length; i += 16) {
      if (fd.data[i + 3] < 250) continue;
      n++;
      for (let k = 0; k < 3; k++) {
        const a = fd.data[i + k],
          b = td.data[i + k];
        sm[k] += a;
        ss[k] += a * a;
        tm[k] += b;
        ts[k] += b * b;
      }
    }
    if (appearance.mode === "auto" && n > 20) {
      const gain: number[] = [],
        off: number[] = [];
      for (let k = 0; k < 3; k++) {
        const ms = sm[k] / n,
          mt = tm[k] / n;
        const sds = Math.sqrt(Math.max(1, ss[k] / n - ms * ms)),
          sdt = Math.sqrt(Math.max(1, ts[k] / n - mt * mt));
        const g = Math.min(1.6, Math.max(0.6, sdt / sds));
        gain[k] = 1 + (g - 1) * opts.blend;
        off[k] = (mt - ms * g) * opts.blend;
      }
      for (let i = 0; i < fd.data.length; i += 4) {
        for (let k = 0; k < 3; k++) fd.data[i + k] = fd.data[i + k] * gain[k] + off[k];
      }
    }

    // local lighting transfer: add (blur(target) - blur(face)) so shadows/highlights match the scene
    if (appearance.mode === "auto" && blurC && opts.blend > 0) {
      const r = Math.max(2, Math.min(bw, bh) * 0.07);
      blurC.width = bw;
      blurC.height = bh;
      const bc = blurC.getContext("2d", { willReadFrequently: true })!;
      fc.putImageData(fd, 0, 0);
      bc.filter = `blur(${r}px)`;
      bc.drawImage(faceC, 0, 0);
      const fb = bc.getImageData(0, 0, bw, bh).data;
      bc.clearRect(0, 0, bw, bh);
      bc.drawImage(out.canvas, bx, by, bw, bh, 0, 0, bw, bh);
      const tb = bc.getImageData(0, 0, bw, bh).data;
      bc.filter = "none";
      const s = opts.blend * 0.9;
      for (let i = 0; i < fd.data.length; i += 4) {
        if (fd.data[i + 3] === 0 || fb[i + 3] < 20) continue;
        for (let k = 0; k < 3; k++) fd.data[i + k] += (tb[i + k] - fb[i + k]) * s;
      }
    }
    if (appearance.mode === "auto") sharpenFace(fd.data, bw, bh);
    adjustFacePixels(fd.data, appearance);
    fc.putImageData(fd, 0, 0);

    // feathered oval mask
    maskC.width = bw;
    maskC.height = bh;
    const mc = maskC.getContext("2d")!;
    const feather = Math.max(1, Math.min(bw, bh) * opts.feather);
    mc.filter = `blur(${feather}px)`;
    mc.fillStyle = "#000";
    mc.beginPath();
    // shrink oval toward center so blur stays inside
    const cx = bw / 2,
      cy = bh / 2,
      shrink = 1 - opts.feather * 1.6;
    OVAL.forEach((i, j) => {
      const p = local[i]!;
      const x = cx + (p.x - cx) * shrink,
        y = cy + (p.y - cy) * shrink;
      j ? mc.lineTo(x, y) : mc.moveTo(x, y);
    });
    mc.closePath();
    mc.fill();
    mc.filter = "none";
    fc.globalCompositeOperation = "destination-in";
    fc.drawImage(maskC, 0, 0);
    fc.globalCompositeOperation = "source-over";

    out.drawImage(faceC, bx, by);
  }
}
