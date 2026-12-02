import { describe, expect, it } from "vitest";
import { createVideoClock, presetRange, sharpenFace, videoSettings } from "@/lib/video-settings";

describe("video processing", () => {
  it("keeps detector timestamps increasing on a second export", () => {
    const next = createVideoClock();
    expect(next(15000)).toBe(15000);
    expect(next(0)).toBe(15001);
    expect(next(33)).toBe(15002);
  });
  it("exports fast video at 24fps and balanced at 30fps", () => {
    expect(videoSettings("fast", null).frameRate).toBe(24);
    expect(videoSettings("balanced", null).frameRate).toBe(30);
    expect(videoSettings("max", null).frameRate).toBeUndefined();
  });
  it.each([5, 10, 15])("selects a %s-second preset without exceeding the video", (seconds) => {
    expect(presetRange(20, 18, seconds)).toEqual([20 - seconds, 20]);
    expect(presetRange(3, 0, seconds)).toEqual([0, 3]);
  });
  it("enhances face detail without changing alpha or border pixels", () => {
    const pixels = new Uint8ClampedArray(3 * 3 * 4).fill(100);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    pixels[16] = 120;
    sharpenFace(pixels, 3, 3);
    expect(pixels[16]).toBeGreaterThan(120);
    expect(pixels[19]).toBe(255);
    expect(pixels[0]).toBe(100);
  });
});
