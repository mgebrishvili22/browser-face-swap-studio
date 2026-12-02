# Browser Face Swap Studio

A face-swap studio that runs in the browser. Pick a source face, drop it onto a photo or a short video, adjust the result, and export — the on-device pipeline never uploads your media.

Built with **TanStack Start + React 19 + TypeScript**, using **MediaPipe** for face landmarks and an **ONNX Runtime Web** pipeline (**InSwapper 128 + ArcFace**) that runs on **WebGPU** with a WASM fallback.

## Highlights

- **On-device neural face swap** — InSwapper 128 + ArcFace embeddings executed locally via `onnxruntime-web`, accelerated by WebGPU when available.
- **Instant preview mode** — landmark triangle warping gives an immediate, zero-download preview before the neural model is loaded.
- **Video support with a real timeline** — trim a clip, choose the frame range, and export video with audio using Mediabunny.
- **Appearance controls** — colour transfer, edge feathering, and lighting adjustments to blend the swapped face into the target.
- **Optional cloud mode** — higher-resolution stills and 3–10 second clips through a server-side AI gateway.
- **Privacy by default** — photos stay on the device unless cloud mode is explicitly selected.
- **Tested** — Vitest unit tests around the face-swap pipeline.

## How it works

1. **Landmarks** — MediaPipe Tasks Vision detects the face mesh on both the source and the target.
2. **Alignment** — a similarity transform aligns the source face to the target pose.
3. **Swap** — `InSwapper 128` generates the swapped face; `ArcFace` embeddings verify/refine identity.
4. **Blend** — the result is warped back, colour-matched, feathered, and composited onto the frame.
5. **Export** — frames are encoded with Mediabunny; audio is preserved from the original clip.

The fast mode skips steps 2–3 and warps the source triangles directly, which is what makes the preview instant.

## Tech stack

| Layer              | Technology                                               |
| ------------------ | -------------------------------------------------------- |
| Framework          | TanStack Start, TanStack Router, TanStack Query          |
| UI                 | React 19, TypeScript, Tailwind CSS v4, shadcn/ui         |
| Computer vision    | MediaPipe Tasks Vision, ONNX Runtime Web (WebGPU / WASM) |
| Models             | InSwapper 128, ArcFace                                   |
| Media              | Mediabunny                                               |
| Testing            | Vitest                                                   |

## Getting started

Requires Node.js 20+ (or Bun).

```bash
bun install
bun run dev
```

The app starts at `http://localhost:8080`. With npm:

```bash
npm install
npm run dev
```

## Environment variables

None. Face swap runs entirely in the browser — copy `.env.example` to `.env` only if you
add your own integration later.

## Scripts

| Command           | Description                  |
| ----------------- | ---------------------------- |
| `bun run dev`     | Start the Vite dev server    |
| `bun run build`   | Production build             |
| `bun run preview` | Preview the production build |
| `bun run test`    | Run the Vitest suite         |
| `bun run lint`    | Lint the project             |
| `bun run format`  | Format with Prettier         |

## Project structure

```
src/
  routes/          file-based routes (index = the studio)
  components/      UI: drop zones, video timeline, appearance controls
  lib/
    faceswap.ts    landmark alignment, warping, compositing
    inswapper.ts   ONNX session management, model loading
    face-appearance.ts
    video-settings.ts
  test/            Vitest suites
```

## Notes

- The first run of the neural mode downloads roughly 780 MB of model weights, then caches them.
- The UI copy is in Georgian; the codebase, comments, and documentation are in English.
- This project is a technical demo. Use it only with media you have the rights to, and respect local laws on synthetic media.
