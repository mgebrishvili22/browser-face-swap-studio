import { describe, expect, it } from "vitest";
import { createSmoother } from "@/lib/faceswap";

const face = (x: number) => Array.from({ length: 12 }, (_, i) => ({ x: x + i * 0.001, y: 0.5 }));

describe("video face smoother", () => {
  it("predicts the last motion through a short detection dropout", () => {
    const smooth = createSmoother();
    smooth([face(0.2)]);
    const detected = smooth([face(0.21)]);
    const held = smooth([]);
    expect(detected).toHaveLength(1);
    expect(held).toHaveLength(1);
    expect(held[0]![0]!.x).toBeGreaterThan(detected[0]![0]!.x);
  });

  it("keeps the held face for a while, then clears it", () => {
    const smooth = createSmoother();
    smooth([face(0.1)]);
    for (let i = 0; i < 30; i++) smooth([]);
    expect(smooth([])).toHaveLength(0);
  });

  it("keeps face order stable when detections arrive swapped", () => {
    const smooth = createSmoother();
    smooth([face(0.2), face(0.8)]);
    const ordered = smooth([face(0.8), face(0.2)]);
    expect(ordered[0]![0]!.x).toBeLessThan(ordered[1]![0]!.x);
  });
});
