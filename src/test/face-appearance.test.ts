import { describe, expect, it } from "vitest";
import { adjustFacePixels, DEFAULT_FACE_APPEARANCE } from "@/lib/face-appearance";

const manual = { ...DEFAULT_FACE_APPEARANCE, mode: "manual" as const };
describe("manual face grading", () => {
  it("leaves neutral manual pixels and texture exactly unchanged", () => {
    const px = new Uint8ClampedArray([90, 130, 170, 123, 120, 110, 100, 255]);
    const original = px.slice();
    adjustFacePixels(px, manual);
    expect(px).toEqual(original);
  });
  it("adjusts illumination without modifying alpha or transparent background", () => {
    const px = new Uint8ClampedArray([50, 60, 70, 123, 10, 20, 30, 0]);
    adjustFacePixels(px, { ...manual, brightness: 100 });
    expect(Array.from(px)).toEqual([100, 120, 140, 123, 10, 20, 30, 0]);
  });
  it("changes warmth predictably without adding grain", () => {
    const px = new Uint8ClampedArray([100, 100, 100, 255, 100, 100, 100, 255]);
    adjustFacePixels(px, { ...manual, warmth: 100 });
    expect(Array.from(px)).toEqual([130, 100, 70, 255, 130, 100, 70, 255]);
  });
  it("removes saturation and increases contrast according to controls", () => {
    const gray = new Uint8ClampedArray([100, 50, 0, 255]);
    adjustFacePixels(gray, { ...manual, saturation: -100 });
    expect(Array.from(gray)).toEqual([57, 57, 57, 255]);
    const contrast = new Uint8ClampedArray([150, 100, 128, 255]);
    adjustFacePixels(contrast, { ...manual, contrast: 100 });
    expect(Array.from(contrast)).toEqual([172, 72, 128, 255]);
  });
});
