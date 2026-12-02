import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEFAULT_FACE_APPEARANCE, type FaceAppearance } from "@/lib/face-appearance";

export function FaceAppearanceControls({
  value,
  onChange,
  busy,
}: {
  value: FaceAppearance;
  onChange: (value: FaceAppearance) => void;
  busy: boolean;
}) {
  return (
    <section className="mt-4 border-y border-border py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">სახის ფერი და განათება</h2>
        <div className="flex items-center gap-1" role="group" aria-label="სახის ფერის რეჟიმი">
          {(["auto", "manual"] as const).map((mode) => (
            <Button
              key={mode}
              size="sm"
              variant={value.mode === mode ? "default" : "outline"}
              aria-pressed={value.mode === mode}
              disabled={busy}
              onClick={() => onChange({ ...value, mode })}
            >
              {mode === "auto" ? "ავტომატური" : "ხელით"}
            </Button>
          ))}
          {value.mode === "manual" && (
            <Button
              size="icon"
              variant="ghost"
              title="ფერის აღდგენა"
              aria-label="ფერის აღდგენა"
              disabled={busy}
              onClick={() => onChange({ ...DEFAULT_FACE_APPEARANCE, mode: "manual" })}
            >
              <RotateCcw />
            </Button>
          )}
        </div>
      </div>
      {value.mode === "manual" && (
        <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ["brightness", "განათება"],
              ["contrast", "კონტრასტი"],
              ["saturation", "ფერის ინტენსივობა"],
              ["warmth", "სითბო"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="min-w-0 text-sm">
              <span className="flex justify-between gap-2 text-muted-foreground">
                <span>{label}</span>
                <output className="font-mono tabular-nums">
                  {value[key] > 0 ? "+" : ""}
                  {value[key]}
                </output>
              </span>
              <input
                aria-label={label}
                type="range"
                min={-100}
                max={100}
                step={1}
                value={value[key]}
                disabled={busy}
                onChange={(e) => onChange({ ...value, [key]: Number(e.target.value) })}
                className="mt-3 w-full accent-[var(--primary)]"
              />
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
