export type VideoQuality = "fast" | "balanced" | "max";
export type VideoMeta = { dur: number; w: number; h: number };

/** Share a clock across conversions because the detector survives each export. */
export function createVideoClock() {
  let last = 0;
  return (timestamp: number) => {
    last = Math.max(last + 1, Number.isFinite(timestamp) ? Math.round(timestamp) : 0);
    return last;
  };
}

export function videoSettings(q: VideoQuality, meta: VideoMeta | null) {
  const cap = q === "fast" ? 720 : q === "balanced" ? 1080 : Infinity;
  const out: { bitrate: number; frameRate?: number; width?: number; height?: number } = {
    bitrate: q === "max" ? 20_000_000 : q === "balanced" ? 10_000_000 : 5_000_000,
  };
  if (q !== "max") out.frameRate = q === "fast" ? 24 : 30;
  if (meta && Math.min(meta.w, meta.h) > cap) {
    const k = cap / Math.min(meta.w, meta.h);
    out.width = Math.round((meta.w * k) / 2) * 2;
    out.height = Math.round((meta.h * k) / 2) * 2;
  }
  return out;
}

export function presetRange(duration: number, start: number, seconds: number): [number, number] {
  const length = Math.min(duration, seconds);
  const from = Math.max(0, Math.min(start, duration - length));
  return [from, from + length];
}

/** Conservative unsharp mask; applied only to generated face pixels. */
export function sharpenFace(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  strength = 0.35,
) {
  const original = pixels.slice();
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      if ((original[i + 3] ?? 0) < 240) continue;
      for (let c = 0; c < 3; c++) {
        const center = original[i + c] ?? 0;
        const mean =
          ((original[i - 4 + c] ?? center) +
            (original[i + 4 + c] ?? center) +
            (original[i - width * 4 + c] ?? center) +
            (original[i + width * 4 + c] ?? center)) /
          4;
        const detail = Math.max(-16, Math.min(16, center - mean));
        pixels[i + c] = center + detail * strength;
      }
    }
  }
}
