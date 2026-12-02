import { cloudClipDuration } from "@/lib/cloud-video";

export async function prepareCloudClip(file: File, range: [number, number], signal: AbortSignal, onProgress: (p: number) => void) {
  cloudClipDuration(range);
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target });
  let conversion: Awaited<ReturnType<typeof mb.Conversion.init>> | undefined;
  const cancel = () => { void conversion?.cancel(); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    conversion = await mb.Conversion.init({ input, output, trim: { start: range[0], end: range[1] }, video: { forceTranscode: true, width: 1280, height: 720, fit: "contain", frameRate: 24, bitrate: 2_000_000 } });
    if (!conversion.isValid) throw new Error("Unsupported video format");
    conversion.onProgress = onProgress;
    signal.throwIfAborted();
    await conversion.execute();
    signal.throwIfAborted();
    if (!target.buffer) throw new Error("Video export failed");
    const blob = new Blob([target.buffer], { type: "video/mp4" });
    if (blob.size > 18_000_000) throw new Error("Cloud ვიდეო ძალიან დიდია");
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string" ? resolve(reader.result.split(",")[1] ?? "") : reject(new Error("Video read failed"));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } finally { signal.removeEventListener("abort", cancel); input.dispose(); }
}

// Reuse the original conversion for timing and audio; only the video pixels come from Cloud.
export async function mergeCloudClip(file: File, range: [number, number], video: string, signal: AbortSignal) {
  const mb = await import("mediabunny");
  const bytes = Uint8Array.from(atob(video), (c) => c.charCodeAt(0));
  const cloud = new mb.Input({ source: new mb.BlobSource(new Blob([bytes], { type: "video/mp4" })), formats: mb.ALL_FORMATS });
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target });
  let conversion: Awaited<ReturnType<typeof mb.Conversion.init>> | undefined;
  const cancel = () => { void conversion?.cancel(); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const track = await cloud.getPrimaryVideoTrack();
    if (!track) throw new Error("Cloud video has no frames");
    const sink = new mb.VideoSampleSink(track);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    let lock: Promise<unknown> = Promise.resolve();
    conversion = await mb.Conversion.init({ input, output, trim: { start: range[0], end: range[1] }, video: {
      forceTranscode: true, frameRate: 24, bitrate: 8_000_000,
      process: (sample) => {
        const job = lock.then(async () => {
          signal.throwIfAborted();
          const frame = await sink.getSample(Math.max(0, sample.timestamp));
          if (!frame) throw new Error("Cloud video frame missing");
          try {
            canvas.width = frame.displayWidth; canvas.height = frame.displayHeight;
            frame.draw(ctx, 0, 0);
            return new mb.VideoSample(canvas, { timestamp: sample.timestamp, duration: sample.duration });
          } finally { frame.close(); }
        });
        lock = job.then(() => undefined, () => undefined);
        return job;
      },
    } });
    if (!conversion.isValid) throw new Error("Unsupported video export");
    signal.throwIfAborted();
    await conversion.execute();
    signal.throwIfAborted();
    if (!target.buffer) throw new Error("Video export failed");
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally { signal.removeEventListener("abort", cancel); cloud.dispose(); input.dispose(); }
}