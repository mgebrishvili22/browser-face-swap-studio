import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cloudJobState } from "@/lib/cloud-video";

const Input = z.object({
  face: z.string().max(12_000_000),
  target: z.string().max(12_000_000),
});

function toBlob(dataUrl: string) {
  const [head, b64] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(head ?? "")?.[1] ?? "image/jpeg";
  return new Blob([Uint8Array.from(atob(b64 ?? ""), (c) => c.charCodeAt(0))], { type: mime });
}

export const cloudFaceSwap = createServerFn({ method: "POST" })
  .inputValidator((d) => Input.parse(d))
  .handler(async ({ data }) => {
    const { editImage, GatewayError } = await import("@lovable.dev/ai-gateway");
    try {
      const res = await editImage({
        model: "openai/gpt-image-2.5-sunburst",
        image: [toBlob(data.target), toBlob(data.face)],
        prompt:
          "Face swap. Image 1 is the target photo, image 2 is the face reference. Replace the face of the person in image 1 with the face and identity of the person in image 2 (facial features, skin tone, eye shape, nose, mouth, facial hair). Keep EVERYTHING else from image 1 exactly the same: pose, head angle, expression, hair, body, clothing, background, lighting, colors, framing and photo style. Photorealistic, seamless blend, natural skin texture, no artifacts.",
        quality: "high",
        size: "auto",
        output_format: "jpeg",
      });
      const b64 = res.data?.[0]?.b64_json;
      if (!b64) return { error: "AI-მ სურათი არ დააბრუნა" };
      return { image: `data:image/jpeg;base64,${b64}` };
    } catch (e) {
      console.error(e);
      if (e instanceof GatewayError) {
        if (e.httpStatus === 402) return { error: "AI კრედიტები ამოიწურა" };
        if (e.httpStatus === 429) return { error: "ძალიან ბევრი მოთხოვნა, სცადე ცოტა ხანში" };
      }
      return { error: "AI დამუშავება ვერ მოხერხდა" };
    }
  });

export const startCloudVideo = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({
    face: z.string().max(12_000_000),
    video: z.string().max(24_000_000),
    duration: z.number().int().min(3).max(10),
    portrait: z.boolean(),
    resolution: z.enum(["720p", "1080p"]),
  }).parse(d))
  .handler(async ({ data }) => {
    const { generateVideo, GatewayError } = await import("@lovable.dev/ai-gateway");
    try {
      const job = await generateVideo({
        model: "google/gemini-omni-1.1-flash",
        input: [
          { type: "text", text: "Edit the supplied video: replace the visible person's face with the identity in the reference photo consistently in EVERY frame. Preserve the original motion, expressions, pose, hair, clothes, background, camera and timing. Seamless photorealistic face blending and natural skin. No cuts or new scenes. Do not change the identity between frames. Preserve audio." },
          { type: "video", mime_type: "video/mp4", data: data.video },
          { type: "image", mime_type: "image/jpeg", data: data.face.split(",")[1] ?? "" },
        ],
        generation_config: { video_config: { task: "edit" } },
        response_format: { type: "video", duration: `${data.duration}s`, resolution: data.resolution, aspect_ratio: data.portrait ? "9:16" : "16:9" },
      });
      return { id: job.id, error: null };
    } catch (e) {
      console.error("Cloud video submission failed", e);
      if (e instanceof GatewayError) console.error("Cloud video diagnosis", JSON.stringify({ code: e.code, remote: e.remote, ids: e.ids, recovery: e.recovery }));
      if (e instanceof GatewayError && e.httpStatus === 400) return { id: null, error: "Cloud სერვისმა ვიდეოს დამუშავება უარყო — ბრაუზერის AI-ზე არ გადართულა" };
      if (e instanceof GatewayError && e.httpStatus === 402) return { id: null, error: "AI კრედიტები ამოიწურა" };
      return { id: null, error: "Cloud ვიდეო ვერ დაიწყო — შეამოწმე კრედიტები ან სცადე მოგვიანებით" };
    }
  });

export const readCloudVideo = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ id: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data }) => {
    const { getVideo, downloadVideo } = await import("@lovable.dev/ai-gateway");
    try {
      const state = cloudJobState(await getVideo(data.id));
      if (state.status !== "completed") return { ...state, video: null, error: state.status === "failed" ? "Cloud ვიდეოს დამუშავება ვერ მოხერხდა" : null };
      const blob = await (await downloadVideo(data.id)).blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { ...state, video: btoa(binary), error: null };
    } catch (e) {
      console.error("Cloud video status failed", e);
      return { status: "failed" as const, progress: 0, video: null, error: "Cloud ვიდეოს მიღება ვერ მოხერხდა" };
    }
  });
