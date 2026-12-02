import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { presetRange } from "@/lib/video-settings";

export function formatTime(t: number) {
  return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
}

export function VideoTimeline({
  url,
  duration,
  range,
  busy,
  onChange,
  onSeek,
}: {
  url: string;
  duration: number;
  range: [number, number];
  busy: boolean;
  onChange: (range: [number, number]) => void;
  onSeek: (time: number) => void;
}) {
  const [frames, setFrames] = useState<string[]>([]);
  const [playhead, setPlayhead] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setFrames([]);
    setPlayhead(0);
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext("2d");
    video.onloadeddata = async () => {
      const images: string[] = [];
      for (let i = 0; i < 8 && !cancelled; i++) {
        const time = Math.min(duration - 0.01, (duration * (i + 0.5)) / 8);
        await new Promise<void>((resolve) => {
          video.onseeked = () => resolve();
          video.currentTime = Math.max(0, time);
        });
        if (cancelled || !context) return;
        context.drawImage(video, 0, 0, 160, 90);
        images.push(canvas.toDataURL("image/jpeg", 0.65));
      }
      if (!cancelled) setFrames(images);
    };
    video.src = url;
    return () => {
      cancelled = true;
      video.onloadeddata = null;
      video.onseeked?.(new Event("seeked"));
      video.removeAttribute("src");
      video.load();
    };
  }, [url, duration]);
  const minimum = Math.min(0.5, duration);
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
        <span>მონაკვეთი</span>
        <span className="font-mono">
          {formatTime(range[0])} – {formatTime(range[1])} · {(range[1] - range[0]).toFixed(1)} წმ
        </span>
      </div>
      <div className="relative h-16 overflow-hidden rounded-md border border-border bg-muted">
        <div className="grid h-full grid-cols-8">
          {frames.map((frame, i) => (
            <img key={i} src={frame} alt="" className="h-full w-full object-cover" />
          ))}
        </div>
        <div
          className="pointer-events-none absolute inset-y-0 border-x-2 border-primary bg-primary/10"
          style={{
            left: `${(range[0] / duration) * 100}%`,
            width: `${((range[1] - range[0]) / duration) * 100}%`,
          }}
        />
        <input
          aria-label="ვიდეოს გადახედვა"
          type="range"
          min={0}
          max={duration}
          step={0.1}
          value={playhead}
          disabled={busy}
          onChange={(e) => {
            const time = +e.target.value;
            setPlayhead(time);
            onSeek(time);
          }}
          className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
        />
        <div
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-foreground"
          style={{ left: `${(playhead / duration) * 100}%` }}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-muted-foreground">
          დასაწყისი · {formatTime(range[0])}
          <input
            aria-label="დასაწყისი"
            type="range"
            min={0}
            max={Math.max(0, range[1] - minimum)}
            step={0.1}
            value={range[0]}
            disabled={busy}
            onChange={(e) => {
              const start = +e.target.value;
              onChange([start, range[1]]);
              onSeek(start);
            }}
            className="mt-2 w-full accent-primary"
          />
        </label>
        <label className="text-sm text-muted-foreground">
          დასასრული · {formatTime(range[1])}
          <input
            aria-label="დასასრული"
            type="range"
            min={Math.min(duration, range[0] + minimum)}
            max={duration}
            step={0.1}
            value={range[1]}
            disabled={busy}
            onChange={(e) => {
              const end = +e.target.value;
              onChange([range[0], end]);
              onSeek(end);
            }}
            className="mt-2 w-full accent-primary"
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {[5, 10, 15].map((seconds) => (
          <Button
            key={seconds}
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              const next = presetRange(duration, range[0], seconds);
              onChange(next);
              onSeek(next[0]);
            }}
          >
            {seconds} წმ
          </Button>
        ))}
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            onChange([0, duration]);
            onSeek(0);
          }}
        >
          სრული ვიდეო
        </Button>
      </div>
    </div>
  );
}
