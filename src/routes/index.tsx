import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { SourceFace } from "@/lib/faceswap";
import { Button } from "@/components/ui/button";
import { VideoTimeline } from "@/components/video-timeline";
import { videoSettings, type VideoQuality as VQ } from "@/lib/video-settings";
import { FaceAppearanceControls } from "@/components/face-appearance-controls";
import { DEFAULT_FACE_APPEARANCE } from "@/lib/face-appearance";
import { useServerFn } from "@tanstack/react-start";
import { cloudFaceSwap, startCloudVideo, readCloudVideo } from "@/lib/cloudswap.functions";
import { cloudClipDuration } from "@/lib/cloud-video";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Browser Face Swap Studio — photo and video face swap" },
      { name: "description", content: "Fast face swap for photos and video with on-device AI, right in your browser." },
      { property: "og:title", content: "Browser Face Swap Studio" },
      { property: "og:description", content: "Face swap for photos and video — on-device AI or cloud AI for short clips." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function loadImg(file: File) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = URL.createObjectURL(file);
  });
}

function Index() {
  const swapCloudPhoto = useServerFn(cloudFaceSwap);
  const submitCloudVideo = useServerFn(startCloudVideo);
  const pollCloudVideo = useServerFn(readCloudVideo);
  const [srcUrl, setSrcUrl] = useState<string | null>(null);
  const [source, setSource] = useState<SourceFace | null>(null);
  const [target, setTarget] = useState<{ file: File; kind: "image" | "video"; url: string } | null>(null);
  const [status, setStatus] = useState("ატვირთე ორივე ფაილი");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ url: string; kind: "image" | "video" } | null>(null);
  const [blend, setBlend] = useState(0.85);
  const [feather, setFeather] = useState(0.06);
  const [appearance, setAppearance] = useState(DEFAULT_FACE_APPEARANCE);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopRef = useRef(false);
  const [srcFile, setSrcFile] = useState<File | null>(null);
  const [mode, setMode] = useState<Mode>("deep");
  const [vmeta, setVmeta] = useState<{ dur: number; w: number; h: number } | null>(null);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [vq, setVq] = useState<VQ>("balanced");
  const cancelRef = useRef<null | (() => void)>(null);
  const runningRef = useRef(false);
  const targetVideoRef = useRef<HTMLVideoElement>(null);
  const cloudAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => cloudAbortRef.current?.abort(), []);
  useEffect(() => () => { if (srcUrl) URL.revokeObjectURL(srcUrl); }, [srcUrl]);
  useEffect(() => () => { if (target) URL.revokeObjectURL(target.url); }, [target]);
  useEffect(() => () => { if (result?.url.startsWith("blob:")) URL.revokeObjectURL(result.url); }, [result]);

  function clearProcess() {
    setResult(null); setProgress(0); setStatus("მზადაა დასამუშავებლად");
  }

  function seekPreview(time: number) {
    const video = targetVideoRef.current;
    if (video) { video.pause(); video.currentTime = time; }
  }

  useEffect(() => {
    import("@/lib/faceswap").then((m) => m.getImageLandmarker()).catch(() => {});
  }, []);

  async function onSource(f?: File) {
    if (!f || busy) return;
    setSrcUrl(URL.createObjectURL(f));
    setSrcFile(f);
    setSource(null);
    setResult(null); setProgress(0);
    setStatus("სახის ანალიზი…");
    try {
      const m = await import("@/lib/faceswap");
      const s = await m.prepareSource(await loadImg(f));
      if (!s) setStatus("წყარო ფოტოზე სახე ვერ მოიძებნა");
      else { setSource(s); setStatus("წყარო სახე მზადაა"); }
    } catch { setStatus("წყარო ფოტო მზადაა — სწრაფი რეჟიმის ანალიზი ვერ მოხერხდა"); }
  }

  function onTarget(f?: File) {
    if (!f || busy) return;
    setResult(null);
    setProgress(0); setStatus("მზადაა დასამუშავებლად");
    const url = URL.createObjectURL(f);
    setTarget({ file: f, kind: f.type.startsWith("video") ? "video" : "image", url });
    setVmeta(null);
    if (f.type.startsWith("video")) {
      const v = document.createElement("video");
      v.preload = "metadata"; v.src = url;
      v.onloadedmetadata = () => {
        const dur = isFinite(v.duration) ? v.duration : 0;
        setVmeta({ dur, w: v.videoWidth, h: v.videoHeight });
        setRange([0, Math.min(dur, mode === "cloud" ? 10 : 15)]);
      };
    }
  }

  async function run() {
    if (!target || !srcFile || !canvasRef.current || runningRef.current) return;
    runningRef.current = true;
    try {
      if (mode === "cloud") {
        if (target.kind === "image") await runCloud();
        else await runCloudVideo();
      }
      else if (mode !== "fast") await runDeep();
      else if (source) {
        setBusy(true); clearProcess(); stopRef.current = false;
        const m = await import("@/lib/faceswap");
        const cv = canvasRef.current;
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("Canvas unavailable");
        if (target.kind === "video") await runVideo();
        else {
          const img = await loadImg(target.file);
          cv.width = img.naturalWidth; cv.height = img.naturalHeight;
          ctx.drawImage(img, 0, 0);
          const r = (await m.getImageLandmarker()).detect(img);
          if (!r.faceLandmarks.length) { setStatus("სამიზნეზე სახე ვერ მოიძებნა"); return; }
          m.swapFaces(ctx, source, r.faceLandmarks, { blend, feather, appearance });
          const blob = await canvasBlob(cv);
          setResult({ url: URL.createObjectURL(blob), kind: "image" });
          setStatus(`მზადაა — შეიცვალა ${r.faceLandmarks.length} სახე`); setProgress(1);
        }
      }
    } catch (e) {
      console.error(e); setStatus(stopRef.current ? "გაჩერდა" : "შეცდომა დამუშავებისას — სცადე ხელახლა");
    } finally { runningRef.current = false; cancelRef.current = null; cloudAbortRef.current = null; setBusy(false); }
  }

  async function runVideo(latent?: Float32Array) {
    if (!target || !canvasRef.current) return;
    const cv = canvasRef.current;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas unavailable");
    const [mb, fs] = await Promise.all([import("mediabunny"), import("@/lib/faceswap")]);
    const ai = latent ? await import("@/lib/inswapper") : null;
    const lm = await fs.getVideoLandmarker();
    const smooth = fs.createSmoother();
    let lock: Promise<unknown> = Promise.resolve();
    const input = new mb.Input({ source: new mb.BlobSource(target.file), formats: mb.ALL_FORMATS });
    const outputTarget = new mb.BufferTarget();
    const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target: outputTarget });
    try {
      const conv = await mb.Conversion.init({
        input, output,
        ...(vmeta && range[1] > range[0] ? { trim: { start: range[0], end: range[1] } } : {}),
        video: {
          forceTranscode: true, ...videoSettings(vq, vmeta),
          // Frames must be processed strictly one at a time on the shared canvas; overlapping
          // async calls let a raw frame overwrite a swapped one before it is snapshotted (flicker).
          process: (sample) => {
            const job = lock.then(async () => {
              if (stopRef.current) return null;
              const w = sample.displayWidth, h = sample.displayHeight;
              if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
              sample.draw(ctx, 0, 0, w, h);
              const r = fs.detectVideoFaces(lm, cv, sample.timestamp * 1000);
              const faces = smooth(r.faceLandmarks);
              if (faces.length) {
                if (ai && latent) await ai.deepSwap(ctx, latent, faces, appearance, { restore: vq === "max" });
                else if (source) fs.swapFaces(ctx, source, faces, { blend, feather, appearance });
              }
              return new mb.VideoSample(cv, { timestamp: sample.timestamp, duration: sample.duration });
            });
            lock = job.then(() => undefined, () => undefined);
            return job;
          },
        },
      });
      if (!conv.isValid) throw new Error("Unsupported video format");
      let cancelPromise: Promise<void> | null = null;
      cancelRef.current = () => { cancelPromise ??= conv.cancel(); };
      conv.onProgress = (p) => { if (!stopRef.current) { setProgress(p); setStatus(`ვიდეო მუშავდება… ${Math.round(p * 100)}%`); } };
      setStatus("ვიდეო მუშავდება…");
      if (!stopRef.current) await conv.execute();
      if (cancelPromise) await cancelPromise;
      if (stopRef.current) { setStatus("გაჩერდა"); setProgress(0); return; }
      const buf = outputTarget.buffer;
      if (!buf) throw new Error("Video export failed");
      setResult({ url: URL.createObjectURL(new Blob([buf], { type: "video/mp4" })), kind: "video" });
      setProgress(1); setStatus("ვიდეო მზადაა");
    } finally { cancelRef.current = null; input.dispose(); }
  }

  async function runCloud() {
    if (!srcFile || !target) return;
    setBusy(true); setResult(null); setProgress(0.15); setStatus("Cloud AI ამუშავებს… (10–40 წმ)");
    try {
      const [face, tgt] = await Promise.all([toJpegDataUrl(srcFile, 1024), toJpegDataUrl(target.file, 1536)]);
      const r = await swapCloudPhoto({ data: { face, target: tgt } });
      if ("error" in r && r.error) { setStatus(r.error); return; }
      const image = "image" in r ? r.image : undefined;
      const cv = canvasRef.current;
      if (!image || !cv) throw new Error("Cloud image missing");
      const ctx = cv.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      const out = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = image; });
      cv.width = out.naturalWidth; cv.height = out.naturalHeight;
      ctx.drawImage(out, 0, 0);
      setResult({ url: image, kind: "image" }); setProgress(1); setStatus("მზადაა — Cloud AI");
    } catch (e) { console.error(e); setStatus("Cloud AI შეცდომა"); }
    finally { setBusy(false); }
  }

  async function runCloudVideo() {
    if (!srcFile || !target || !vmeta) return;
    let duration: number;
    try { duration = cloudClipDuration(range); } catch { setStatus("Cloud ვიდეოსთვის აირჩიე 3–10 წამი"); return; }
    setBusy(true); clearProcess(); stopRef.current = false;
    const controller = new AbortController(); cloudAbortRef.current = controller;
    cancelRef.current = () => controller.abort();
    try {
      const { prepareCloudClip, mergeCloudClip } = await import("@/lib/cloud-video-export");
      setStatus("Cloud ვიდეოს მონაკვეთი მზადდება…");
      const [face, video] = await Promise.all([
        toJpegDataUrl(srcFile, 1024),
        prepareCloudClip(target.file, range, controller.signal, (p) => setProgress(p * 0.1)),
      ]);
      controller.signal.throwIfAborted();
      setStatus("Cloud AI ცვლის ვიდეოს სახეს…"); setProgress(0.15);
      const job = await submitCloudVideo({ data: { face, video, duration, portrait: vmeta.h > vmeta.w, resolution: vq === "fast" ? "720p" : "1080p" }, signal: controller.signal });
      if (!job.id || job.error) { setStatus(job.error ?? "Cloud ვიდეო ვერ დაიწყო"); return; }
      while (!controller.signal.aborted) {
        const state = await pollCloudVideo({ data: { id: job.id }, signal: controller.signal });
        if (state.error) { setStatus(state.error); return; }
        if (state.video) {
          setStatus("Cloud ვიდეო მზადაა — ხმა ბრუნდება…"); setProgress(0.9);
          const blob = await mergeCloudClip(target.file, range, state.video, controller.signal);
          setResult({ kind: "video", url: URL.createObjectURL(blob) });
          setProgress(1); setStatus("ვიდეო მზადაა — Cloud AI"); return;
        }
        setProgress(0.15 + Math.min(100, Math.max(0, state.progress)) / 100 * 0.7);
        await new Promise<void>((resolve) => {
          const done = () => { clearTimeout(timer); controller.signal.removeEventListener("abort", done); resolve(); };
          const timer = setTimeout(done, 5000);
          controller.signal.addEventListener("abort", done, { once: true });
        });
      }
    } catch (e) {
      console.error(e);
      setStatus(controller.signal.aborted ? "გაჩერდა — Cloud დავალება შესაძლოა გაგრძელდეს" : "Cloud ვიდეოს შეცდომა — ბრაუზერის AI-ზე არ გადართულა");
    }
  }

  async function runDeep() {
    if (!srcFile || !target || !canvasRef.current) return;
    setBusy(true); setResult(null); setProgress(0); stopRef.current = false;
    const cv = canvasRef.current;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas unavailable");
    try {
      const ai = await import("@/lib/inswapper");
      const fs = await import("@/lib/faceswap");
      const isImage = target.kind === "image";

      // On photos, measure the target face before loading models: the 1024px restorer only
      // adds real detail when the face already has enough pixels, so smaller faces keep the
      // 512px pass (2.4x faster and less invented detail).
      let photo: { faces: any[][]; width: number } | null = null;
      if (isImage) {
        setStatus("სამიზნე სახის ძებნა…");
        const img = await loadImg(target.file);
        cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        ctx.drawImage(img, 0, 0);
        const faces = (await fs.getImageLandmarker()).detect(img).faceLandmarks;
        const first = faces[0];
        if (!first) { setStatus("სამიზნეზე სახე ვერ მოიძებნა"); return; }
        photo = { faces, width: Math.abs((first[234]?.x ?? 0) - (first[454]?.x ?? 0)) * cv.width };
      }

      const useHd = !!photo && photo.width >= HD_FACE_WIDTH;
      // A photo is a single frame, so a restoration pass is always worth it; videos pay per
      // frame, so they keep it behind the "max" quality choice.
      const opts = useHd ? { restoreHd: true } : { restore: isImage || vq === "max" };
      await ai.loadDeepModels((p, label) => { setProgress(p); setStatus(`${label} ${Math.round(p * 100)}%`); }, opts);
      setStatus("სახის იდენტობის ანალიზი…"); setProgress(0);
      const latent = await ai.sourceLatent(await loadImg(srcFile));
      if (!latent) { setStatus("წყარო ფოტოზე სახე ვერ მოიძებნა"); return; }
      if (photo) {
        setStatus("AI ცვლის სახეს…");
        await ai.deepSwap(ctx, latent, photo.faces, appearance, opts);
        const blob = await canvasBlob(cv);
        setResult({ url: URL.createObjectURL(blob), kind: "image" }); setProgress(1);
        setStatus(`მზადაა — ${photo.faces.length} სახე (${ai.backendName()}${useHd ? " · 1024" : ""})`);
      } else {
        await runVideo(latent);
      }
    } catch (e) {
      console.error(e);
      setStatus(stopRef.current ? "გაჩერდა" : "AI შეცდომა — სცადე „სწრაფი“ რეჟიმი");
    } finally { cancelRef.current = null; setBusy(false); }
  }

  const ready = !!srcFile && !!target && !busy && (mode !== "fast" || !!source);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-5 py-10">
        <header className="mb-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-5xl tracking-tight md:text-7xl">
              Face<span className="text-primary">Swap</span>
            </h1>
            <p className="mt-2 text-muted-foreground">ფოტო და ვიდეო · ბრაუზერის AI და Cloud AI</p>
          </div>
          <span className="rounded-full border border-border px-3 py-1 font-mono text-xs text-muted-foreground">{status}</span>
        </header>

        <div className="grid gap-5 md:grid-cols-2">
          <Drop label="01 · სახე (ფოტო)" accept="image/*" onFile={onSource}>
            {srcUrl && <img src={srcUrl} alt="წყარო" className="h-full w-full object-contain" />}
          </Drop>
          <Drop label="02 · სამიზნე (ფოტო ან ვიდეო)" accept="image/*,video/*" onFile={onTarget}>
            {target ? (target.kind === "image"
              ? <img src={target.url} alt="სამიზნე" className="h-full w-full object-contain" />
              : <video ref={targetVideoRef} src={target.url} muted controls className="h-full w-full object-contain" />) : undefined}
          </Drop>
        </div>

        <div className="mt-6 grid gap-2 sm:grid-cols-3">
          {MODES.map((o) => (
            <Button variant="outline" key={o.id} onClick={() => { setMode(o.id); if (o.id === "cloud" && vmeta) setRange([0, Math.min(vmeta.dur, 10)]); clearProcess(); }} disabled={busy}
              className={`h-auto min-w-0 flex-col items-start whitespace-normal rounded-md border p-4 text-left transition ${mode === o.id ? "border-primary bg-primary/10" : "border-border bg-card hover:border-primary/50"}`}>
              <span className="block font-semibold">{o.label}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{o.desc}</span>
            </Button>
          ))}
        </div>

        {target?.kind === "video" && vmeta && vmeta.dur > 0 && (
          <section className="mt-4 grid gap-5 border-y border-border py-5 md:grid-cols-[2fr_1fr]">
            <VideoTimeline url={target.url} duration={vmeta.dur} range={range} busy={busy}
              onChange={(next) => { setRange(next); clearProcess(); }} onSeek={seekPreview} />
            <div className="grid gap-2">
              {VQS.map((o) => (
                <Button variant="outline" key={o.id} onClick={() => { setVq(o.id); clearProcess(); }} disabled={busy}
                  className={`h-auto flex-col items-start whitespace-normal rounded-md border px-3 py-2 text-left text-sm transition ${vq === o.id ? "border-primary bg-primary/10" : "border-border hover:border-primary/50"}`}>
                  <span className="font-semibold">{o.label}</span>
                  <span className="block text-xs text-muted-foreground">{o.desc}</span>
                </Button>
              ))}
            </div>
          </section>
        )}

        {mode === "cloud" && target?.kind === "video" && <p className="mt-4 text-sm text-muted-foreground">Cloud AI · 3–10 წამი · კრედიტების ხარჯით · ფაილები იგზავნება Cloud-ში</p>}
        {mode === "fast" && target?.kind === "video" && <p className="mt-4 text-sm text-muted-foreground">„სწრაფი“ ვიდეოში 2D ნიღაბია — კადრში იძვრის. რეალისტური შედეგისთვის გამოიყენე „ბრაუზერის AI · მაღალი“ ან „Cloud AI“.</p>}

        {mode !== "cloud" && <FaceAppearanceControls
          value={appearance} busy={busy} onChange={(next) => { setAppearance(next); clearProcess(); }} />}

        <section className="mt-4 grid gap-5 rounded-2xl border border-border bg-card p-5 md:grid-cols-[1fr_1fr_auto] md:items-center">
          {mode === "fast" && appearance.mode === "auto" ? <Slider label="ფერის შერწყმა" value={blend} min={0} max={1} step={0.05} onChange={setBlend} /> : <div />}
           {mode !== "cloud" ? <Slider label="კიდეების რბილობა" value={feather} min={0.02} max={0.15} step={0.01} onChange={setFeather} /> : <div />}
          <div className="flex gap-2">
            {busy && target?.kind === "video" && (
              <Button variant="outline" onClick={() => { stopRef.current = true; cancelRef.current?.(); }} className="rounded-xl border border-border px-5 py-3 text-sm">გაჩერება</Button>
            )}
            <Button onClick={run} disabled={!ready} className="rounded-xl bg-primary px-7 py-3 font-semibold text-primary-foreground shadow-glow transition hover:brightness-110 disabled:opacity-40">
              {busy ? "მუშავდება…" : "შეცვლა"}
            </Button>
          </div>
        </section>

        <div className="mt-4 h-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${progress * 100}%` }} />
        </div>

        <section className="mt-6 overflow-hidden rounded-2xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-3">
            <span className="font-mono text-xs uppercase tracking-widest text-muted-foreground">შედეგი</span>
            {result && (
              <a href={result.url} download={result.kind === "image" ? "faceswap.png" : "faceswap.mp4"} className="text-sm font-semibold text-primary">
                ჩამოტვირთვა ↓
              </a>
            )}
          </div>
          <div className="flex min-h-[320px] items-center justify-center bg-muted/40 p-4">
            <canvas ref={canvasRef} className={`max-h-[70vh] max-w-full ${busy || (result && result.kind === "image") ? "" : "hidden"}`} />
            {result?.kind === "video" && !busy && <video src={result.url} controls className="max-h-[70vh] max-w-full" />}
            {!busy && !result && <p className="text-sm text-muted-foreground">შედეგი აქ გამოჩნდება</p>}
          </div>
        </section>
      </div>
    </main>
  );
}

const VQS: { id: VQ; label: string; desc: string }[] = [
  { id: "fast", label: "სწრაფი", desc: "720p · 24 კადრი/წმ" },
  { id: "balanced", label: "ბალანსი", desc: "1080p · 30 კადრი/წმ" },
  { id: "max", label: "მაქსიმალური", desc: "ორიგინალი ზომა და კადრები" },
];

/** Face width in the frame at which the 1024px restorer stops inventing pixels: the crop
 *  maps ~1.6x the face width, so ~620px of face fills a 1024px crop. */
const HD_FACE_WIDTH = 620;

function canvasBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob); else reject(new Error("Image export failed"));
  }, "image/png"));
}

type Mode = "cloud" | "deep" | "fast";
const MODES: { id: Mode; label: string; desc: string }[] = [
  { id: "cloud", label: "Cloud AI · მაქსიმუმი", desc: "ფოტო და 3–10-წამიანი ვიდეო · კრედიტების ხარჯით." },
  { id: "deep", label: "ბრაუზერის AI · მაღალი", desc: "ნეირონული ქსელი შენს მოწყობილობაზე. ფოტო + ვიდეო ხმით. პირველად ~780 მბ." },
  { id: "fast", label: "სწრაფი", desc: "მყისიერი, AI მოდელის გარეშე. დაბალი ხარისხი." },
];

async function toJpegDataUrl(file: File, max: number) {
  const img = await loadImg(file);
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.92);
}

function Drop({ label, accept, onFile, children }: { label: string; accept: string; onFile: (f?: File) => void; children?: React.ReactNode }) {
  return (
    <label
      className="group relative flex aspect-[4/3] cursor-pointer flex-col overflow-hidden rounded-2xl border border-dashed border-border bg-card transition hover:border-primary"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files[0]); }}
    >
      <span className="absolute left-4 top-3 z-10 font-mono text-xs uppercase tracking-widest text-muted-foreground">{label}</span>
      <div className="flex flex-1 items-center justify-center p-8">
        {children ?? <span className="text-muted-foreground group-hover:text-primary">დააჭირე ან ჩააგდე ფაილი</span>}
      </div>
      <input type="file" accept={accept} className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
    </label>
  );
}

function Slider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="block text-sm">
      <span className="flex justify-between text-muted-foreground"><span>{label}</span><span className="font-mono">{value.toFixed(2)}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="mt-2 w-full accent-[var(--primary)]" />
    </label>
  );
}
