// @ts-nocheck -- numeric hot paths; landmark indices are fixed by the MediaPipe mesh
// Browser-only deep face swap: ArcFace identity embedding + InSwapper 128 generator (ONNX, WebGPU/WASM).
import { getImageLandmarker, OVAL } from "./faceswap";
import { adjustFacePixels, DEFAULT_FACE_APPEARANCE, type FaceAppearance } from "./face-appearance";

const HF = "https://huggingface.co/facefusion/models-3.0.0/resolve/main/";
const MODELS = {
  swap: HF + "inswapper_128_fp16.onnx",
  arc: HF + "arcface_w600k_r50.onnx",
  restore: HF + "gfpgan_1.4.onnx",
  restoreHd: HF + "gpen_bfr_1024.onnx",
};
const SIZES = { swap: 277680829, arc: 174388474, restore: 340299087, restoreHd: 285203703 };
/** GFPGAN works at 512px, i.e. 4x the InSwapper 128px face, and is the "500px" upgrade. */
const RESTORE_SIZE = 512;
/** GPEN-BFR 1024 is used for photos whose face is larger than the 512px restorer. */
const RESTORE_HD_SIZE = 1024;
const ARC = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];
const SWAP_T = ARC.map(([x, y]) => [x + 8, y]); // insightface 128 template

let ort: any;
let swapSess: any,
  arcSess: any,
  restoreSess: any = null,
  restoreHdSess: any = null,
  emap: Float32Array | null = null;

async function fetchCached(url: string, total: number, onBytes: (n: number) => void) {
  const cache = await caches.open("faceswap-models-v1");
  const hit = await cache.match(url);
  if (hit) {
    onBytes(total);
    return new Uint8Array(await hit.arrayBuffer());
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error("model download failed");
  const reader = res.body.getReader();
  let buf = new Uint8Array(total);
  let off = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (off + value.length > buf.length) {
      const nb = new Uint8Array(Math.ceil((off + value.length) * 1.2));
      nb.set(buf);
      buf = nb;
    }
    buf.set(value, off);
    off += value.length;
    onBytes(off);
  }
  const data = buf.subarray(0, off);
  try {
    await cache.put(url, new Response(data));
  } catch {
    /* quota */
  }
  return data;
}

export async function loadDeepModels(
  onProgress: (p: number, label: string) => void,
  options: { restore?: boolean; restoreHd?: boolean } = {},
) {
  const needRestore = options.restore === true && !restoreSess;
  const needHd = options.restoreHd === true && !restoreHdSess;
  if (swapSess && arcSess && emap && !needRestore && !needHd) return;
  ort = await import("onnxruntime-web/webgpu");
  ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
  const tot =
    SIZES.swap + SIZES.arc + (needRestore ? SIZES.restore : 0) + (needHd ? SIZES.restoreHd : 0);
  let a = 0,
    b = 0,
    c = 0,
    d = 0;
  const upd = () => onProgress((a + b + c + d) / tot, "AI მოდელის ჩამოტვირთვა");
  const jobs: Promise<any>[] = [
    fetchCached(MODELS.swap, SIZES.swap, (n) => {
      a = n;
      upd();
    }),
    fetchCached(MODELS.arc, SIZES.arc, (n) => {
      b = n;
      upd();
    }),
    fetch("/emap.bin").then((r) => r.arrayBuffer()),
  ];
  // Keep the optional downloads out of the positional destructuring: requesting only the HD
  // restorer used to shift its bytes into the 512 slot and silently skip the pass.
  const restoreJob = needRestore
    ? fetchCached(MODELS.restore, SIZES.restore, (n) => {
        c = n;
        upd();
      })
    : null;
  const hdJob = needHd
    ? fetchCached(MODELS.restoreHd, SIZES.restoreHd, (n) => {
        d = n;
        upd();
      })
    : null;
  const [swapBytes, arcBytes, em] = await Promise.all(jobs);
  const restoreBytes = restoreJob ? await restoreJob : null;
  const hdBytes = hdJob ? await hdJob : null;
  emap = new Float32Array(em);
  onProgress(1, "AI მოდელის ჩართვა");
  let hasGpu = false;
  try {
    hasGpu = !!(await (navigator as any).gpu?.requestAdapter());
  } catch {
    /* none */
  }
  backend = hasGpu ? "WebGPU" : "CPU";
  const providers = hasGpu ? ["webgpu", "wasm"] : ["wasm"];
  const mk = async (bytes: Uint8Array) => {
    try {
      return await ort.InferenceSession.create(bytes, {
        executionProviders: providers,
        graphOptimizationLevel: "all",
      });
    } catch {
      return await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
    }
  };
  if (!swapSess) swapSess = await mk(swapBytes);
  if (!arcSess) arcSess = await mk(arcBytes);
  if (restoreBytes && !restoreSess) restoreSess = await mk(restoreBytes);
  if (hdBytes && !restoreHdSess) restoreHdSess = await mk(hdBytes);
}

let backend = "CPU";
export function backendName() {
  return backend;
}

type P = { x: number; y: number };
export function fivePoints(lm: P[], W: number, H: number) {
  const g = (i: number) => ({ x: lm[i].x * W, y: lm[i].y * H });
  const avg = (i: number, j: number) => {
    const a = g(i),
      b = g(j);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  return [avg(33, 133), avg(362, 263), g(1), g(61), g(291)];
}

function similarity(src: P[], dst: number[][]) {
  let mx = 0,
    my = 0,
    nx = 0,
    ny = 0;
  src.forEach((p, i) => {
    mx += p.x;
    my += p.y;
    nx += dst[i][0];
    ny += dst[i][1];
  });
  const n = src.length;
  mx /= n;
  my /= n;
  nx /= n;
  ny /= n;
  let num1 = 0,
    num2 = 0,
    den = 0;
  src.forEach((p, i) => {
    const px = p.x - mx,
      py = p.y - my,
      qx = dst[i][0] - nx,
      qy = dst[i][1] - ny;
    num1 += px * qx + py * qy;
    num2 += px * qy - py * qx;
    den += px * px + py * py;
  });
  const a = num1 / den,
    b = num2 / den;
  return { a, b, tx: nx - (a * mx - b * my), ty: ny - (b * mx + a * my) };
}

function invert(m: { a: number; b: number; tx: number; ty: number }) {
  const s = m.a * m.a + m.b * m.b,
    a = m.a / s,
    b = -m.b / s;
  return { a, b, tx: -(a * m.tx - b * m.ty), ty: -(b * m.tx + a * m.ty) };
}

function crop(src: CanvasImageSource, m: any, size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.imageSmoothingQuality = "high";
  x.setTransform(m.a, m.b, -m.b, m.a, m.tx, m.ty);
  x.drawImage(src, 0, 0);
  return x.getImageData(0, 0, size, size).data;
}

function toCHW(px: Uint8ClampedArray, size: number, mean: number, std: number) {
  const n = size * size,
    out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    out[i] = (px[i * 4] - mean) / std;
    out[n + i] = (px[i * 4 + 1] - mean) / std;
    out[2 * n + i] = (px[i * 4 + 2] - mean) / std;
  }
  return out;
}

/** Raw ArcFace identity vector of the source face (512-d, unnormalised). */
export async function sourceEmbedding(img: HTMLImageElement | HTMLCanvasElement) {
  const lm = await getImageLandmarker();
  const r = lm.detect(img);
  if (!r.faceLandmarks.length) return null;
  const W = (img as any).naturalWidth || img.width,
    H = (img as any).naturalHeight || img.height;
  const pts = fivePoints(r.faceLandmarks[0], W, H);
  const px = crop(img, similarity(pts, ARC), 112);
  const t = new ort.Tensor("float32", toCHW(px, 112, 127.5, 127.5), [1, 3, 112, 112]);
  const out = await arcSess.run({ [arcSess.inputNames[0]]: t });
  return out[arcSess.outputNames[0]].data as Float32Array;
}

function l2normalize(e: Float32Array | number[]) {
  let nrm = 0;
  for (const v of e) nrm += v * v;
  nrm = Math.sqrt(nrm) || 1;
  return Array.from(e, (v) => v / nrm);
}

/** Identity latent of the source face (ArcFace → emap → L2 norm). */
export async function sourceLatent(img: HTMLImageElement | HTMLCanvasElement) {
  const e = await sourceEmbedding(img);
  if (!e) return null;
  const ne = l2normalize(e);
  const lat = new Float32Array(512);
  for (let j = 0; j < 512; j++) {
    let s = 0;
    for (let i = 0; i < 512; i++) s += ne[i] * emap![i * 512 + j];
    lat[j] = s;
  }
  let n2 = 0;
  for (const v of lat) n2 += v * v;
  n2 = Math.sqrt(n2);
  for (let j = 0; j < 512; j++) lat[j] /= n2;
  return lat;
}

let maskAlpha: Float32Array | null = null;
function getMask() {
  if (maskAlpha) return maskAlpha;
  const S = 128;
  maskAlpha = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const d = Math.min(x, y, S - 1 - x, S - 1 - y);
      const t = Math.min(1, Math.max(0, (d - 6) / 16));
      maskAlpha[y * S + x] = t * t * (3 - 2 * t);
    }
  return maskAlpha;
}

const maskCanvases = new Map<number, HTMLCanvasElement>();
function maskCanvas(size: number) {
  let c = maskCanvases.get(size);
  if (!c) {
    c = document.createElement("canvas");
    c.width = c.height = size;
    maskCanvases.set(size, c);
  }
  return c;
}

function ovalMask(lm: P[], W: number, H: number, m: any, size = 128) {
  const c = maskCanvas(size);
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.clearRect(0, 0, size, size);
  // Keep the same apparent softness at any size (5px at the 128px swap resolution).
  x.filter = `blur(${(5 * size) / 128}px)`;
  x.fillStyle = "#fff";
  x.beginPath();
  // pull the forehead line down a little so hair stays untouched
  const pts = OVAL.map((i) => {
    const px = lm[i].x * W,
      py = lm[i].y * H;
    return { x: m.a * px - m.b * py + m.tx, y: m.b * px + m.a * py + m.ty };
  });
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length,
    cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  pts.forEach((p, j) => {
    const up = p.y < cy ? 0.88 : 0.97;
    const X = cx + (p.x - cx) * 0.95,
      Y = cy + (p.y - cy) * up;
    j ? x.lineTo(X, Y) : x.moveTo(X, Y);
  });
  x.closePath();
  x.fill();
  x.filter = "none";
  return x.getImageData(0, 0, size, size).data;
}

const outC = typeof document !== "undefined" ? document.createElement("canvas") : null;
const restoreC = typeof document !== "undefined" ? document.createElement("canvas") : null;

/** Separable box blur over planar RGB, used to split GFPGAN output into tone + detail. */
function boxBlur(src: Float32Array, S: number, r: number) {
  const n = S * S,
    tmp = new Float32Array(3 * n),
    out = new Float32Array(3 * n),
    win = 2 * r + 1;
  for (let k = 0; k < 3; k++) {
    const base = k * n;
    for (let y = 0; y < S; y++) {
      const row = y * S;
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += src[base + row + Math.min(S - 1, Math.max(0, x))];
      for (let x = 0; x < S; x++) {
        tmp[base + row + x] = sum / win;
        sum += src[base + row + Math.min(S - 1, x + r + 1)] - src[base + row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < S; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += tmp[base + Math.min(S - 1, Math.max(0, y)) * S + x];
      for (let y = 0; y < S; y++) {
        out[base + y * S + x] = sum / win;
        sum +=
          tmp[base + Math.min(S - 1, y + r + 1) * S + x] - tmp[base + Math.max(0, y - r) * S + x];
      }
    }
  }
  return out;
}

/**
 * Rebuild the 128px swap at 512px with GFPGAN before it reaches the frame. This is the
 * practical answer to "run InSwapper at 500px": the generator is fixed at 128, so the
 * detail is regenerated instead of interpolated.
 */
async function restoreFace(
  ctx: CanvasRenderingContext2D,
  lm: P[],
  W: number,
  H: number,
  m: any,
  sess: any,
  S: number,
) {
  const K = S / 128;
  const mS = { a: m.a * K, b: m.b * K, tx: m.tx * K, ty: m.ty * K };
  const base = crop(ctx.canvas, mS, S);
  const c = restoreC!;
  c.width = c.height = S;
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.imageSmoothingQuality = "high";
  x.putImageData(new ImageData(base, S, S), 0, 0);
  // outC still holds the swapped face plus its soft oval alpha.
  x.drawImage(outC!, 0, 0, S, S);
  const comp = x.getImageData(0, 0, S, S);

  const t = new ort.Tensor("float32", toCHW(comp.data, S, 0, 255), [1, 3, S, S]);
  const res = await sess.run({ [sess.inputNames[0]]: t });
  const o = res[sess.outputNames[0]].data as Float32Array;

  const om = ovalMask(lm, W, H, mS, S);
  const n = S * S,
    out = new ImageData(S, S);

  // GFPGAN rebuilds structure, but it also lifts saturation (rosier skin, glossier lips)
  // which is what made earlier versions read as a beauty filter. Keep the swap's own
  // colours and add back only the fine detail the restorer reconstructed.
  const sharp = new Float32Array(3 * n);
  for (let i = 0; i < 3 * n; i++) sharp[i] = Math.max(0, Math.min(255, o[i] * 255));
  const soft = boxBlur(sharp, S, Math.max(3, Math.round((3 * S) / RESTORE_SIZE)));
  for (let i = 0; i < n; i++) {
    const alpha = om[i * 4 + 3];
    out.data[i * 4 + 3] = alpha;
    if (!alpha) continue;
    for (let k = 0; k < 3; k++) {
      const d = sharp[k * n + i] - soft[k * n + i];
      out.data[i * 4 + k] = comp.data[i * 4 + k] + d;
    }
  }
  x.putImageData(out, 0, 0);

  const inv = invert(mS);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(inv.a, inv.b, -inv.b, inv.a, inv.tx, inv.ty);
  ctx.drawImage(c, 0, 0);
  ctx.restore();
}

/** Swap every detected face in `ctx` (which holds the frame) with the latent identity. */
export async function deepSwap(
  ctx: CanvasRenderingContext2D,
  latent: Float32Array,
  faces: P[][],
  appearance: FaceAppearance = DEFAULT_FACE_APPEARANCE,
  options: { restore?: boolean; restoreHd?: boolean } = {},
) {
  const W = ctx.canvas.width,
    H = ctx.canvas.height;
  const mask = getMask();
  // Manual mode must stay deterministic, so it never runs the auto enhancement pass.
  const restoreLevel =
    appearance.mode !== "auto"
      ? 0
      : options.restoreHd === true && restoreHdSess
        ? 2
        : options.restore === true && restoreSess
          ? 1
          : 0;
  const srcT = new ort.Tensor("float32", latent, [1, 512]);
  for (let fi = 0; fi < faces.length; fi++) {
    const lm = faces[fi];
    const m = similarity(fivePoints(lm, W, H), SWAP_T);
    const px = crop(ctx.canvas, m, 128);
    const t = new ort.Tensor("float32", toCHW(px, 128, 0, 255), [1, 3, 128, 128]);
    const res = await swapSess.run({ target: t, source: srcT });
    const om = ovalMask(lm, W, H, m);
    const o = res[swapSess.outputNames[0]].data as Float32Array;
    const n = 128 * 128,
      img = new ImageData(128, 128);
    for (let i = 0; i < n; i++) {
      img.data[i * 4] = o[i] * 255;
      img.data[i * 4 + 1] = o[n + i] * 255;
      img.data[i * 4 + 2] = o[2 * n + i] * 255;
      img.data[i * 4 + 3] = mask[i] * om[i * 4 + 3];
    }

    // Realism: match swapped skin tone/contrast to the original face so it blends into the scene lighting.
    const sm = [0, 0, 0],
      ss = [0, 0, 0],
      tm = [0, 0, 0],
      ts = [0, 0, 0];
    let cnt = 0;
    for (let i = 0; i < n; i++) {
      if (img.data[i * 4 + 3] < 200) continue;
      cnt++;
      for (let k = 0; k < 3; k++) {
        const a = img.data[i * 4 + k],
          b = px[i * 4 + k];
        sm[k] += a;
        ss[k] += a * a;
        tm[k] += b;
        ts[k] += b * b;
      }
    }
    if (appearance.mode === "auto" && cnt > 200) {
      const g = [0, 0, 0],
        o = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const ms = sm[k] / cnt,
          mt = tm[k] / cnt;
        const sds = Math.sqrt(Math.max(1, ss[k] / cnt - ms * ms)),
          sdt = Math.sqrt(Math.max(1, ts[k] / cnt - mt * mt));
        const gg = Math.min(1.3, Math.max(0.75, sdt / sds));
        // partial transfer keeps identity while removing the "pasted" colour cast
        g[k] = 1 + (gg - 1) * 0.7;
        o[k] = (mt - ms * g[k]) * 0.7;
      }
      for (let i = 0; i < n; i++)
        for (let k = 0; k < 3; k++)
          img.data[i * 4 + k] = img.data[i * 4 + k] * (g[k] * 0.7 + 0.3) + o[k];
    }

    // Color controls never synthesize skin texture or re-inject the target identity's detail.
    adjustFacePixels(img.data, appearance);

    if (!outC) throw new Error("Face canvas unavailable");
    outC.width = outC.height = 128;
    const outputContext = outC.getContext("2d");
    if (!outputContext) throw new Error("Face canvas unavailable");
    outputContext.putImageData(img, 0, 0);
    if (restoreLevel && restoreC) {
      await restoreFace(
        ctx,
        lm,
        W,
        H,
        m,
        restoreLevel === 2 ? restoreHdSess : restoreSess,
        restoreLevel === 2 ? RESTORE_HD_SIZE : RESTORE_SIZE,
      );
    } else {
      const inv = invert(m);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.setTransform(inv.a, inv.b, -inv.b, inv.a, inv.tx, inv.ty);
      ctx.drawImage(outC, 0, 0);
      ctx.restore();
    }
  }
}
