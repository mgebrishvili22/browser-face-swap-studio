export function cloudClipDuration(range: [number, number]) {
  const duration = range[1] - range[0];
  if (!Number.isFinite(duration) || duration < 3 || duration > 10) {
    throw new Error("Cloud ვიდეოსთვის აირჩიე 3–10 წამი");
  }
  return Math.ceil(duration);
}

export function cloudJobState(value: unknown) {
  if (!value || typeof value !== "object" || !("status" in value)) throw new Error("Invalid video status");
  const status = value.status;
  if (status !== "queued" && status !== "in_progress" && status !== "completed" && status !== "failed") throw new Error("Invalid video status");
  return { status, progress: "progress" in value && typeof value.progress === "number" ? value.progress : 0 };
}