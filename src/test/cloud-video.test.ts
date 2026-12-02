import { describe, expect, it } from "vitest";
import { cloudClipDuration, cloudJobState } from "@/lib/cloud-video";

describe("Cloud video", () => {
  it("accepts 3–10-second clips only", () => {
    expect(cloudClipDuration([4, 7])).toBe(3);
    expect(cloudClipDuration([4, 14])).toBe(10);
    expect(() => cloudClipDuration([0, 2.9])).toThrow();
    expect(() => cloudClipDuration([0, 10.1])).toThrow();
  });
  it("reads completion and rejects invalid job states", () => {
    expect(cloudJobState({ status: "completed", progress: 100 })).toEqual({ status: "completed", progress: 100 });
    expect(() => cloudJobState({ status: "missing" })).toThrow();
  });
});