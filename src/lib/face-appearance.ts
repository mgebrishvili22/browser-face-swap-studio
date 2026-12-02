/** Deterministic, browser-safe grading of the swapped face only; never synthesizes texture. */
export type FaceAppearance = {
  mode: "auto" | "manual";
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
};

export const DEFAULT_FACE_APPEARANCE: FaceAppearance = {
  mode: "auto",
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
};

export function adjustFacePixels(pixels: Uint8ClampedArray, settings: FaceAppearance) {
  if (settings.mode !== "manual") return;
  const exposure = 2 ** (settings.brightness / 100);
  const contrast = 1 + settings.contrast / 100;
  const saturation = 1 + settings.saturation / 100;
  const warm = settings.warmth * 0.3;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const r = pixels[i] ?? 0,
      g = pixels[i + 1] ?? 0,
      b = pixels[i + 2] ?? 0;
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    pixels[i] = ((luma + (r - luma) * saturation - 128) * contrast + 128) * exposure + warm;
    pixels[i + 1] = ((luma + (g - luma) * saturation - 128) * contrast + 128) * exposure;
    pixels[i + 2] = ((luma + (b - luma) * saturation - 128) * contrast + 128) * exposure - warm;
  }
}
