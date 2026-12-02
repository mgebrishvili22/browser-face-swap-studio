# Video improvements
- [x] Add a dedicated Cloud video-edit submission and polling path for a selected 3–10-second clip without browser AI fallback.
- [ ] Verify successful Cloud results and repeat successful exports: blocked by Cloud video submission returning HTTP 400 for the SDK-typed video-edit request; no job is created.
- [x] Verify local clip preparation and audio merge (3-second MP4 with audio), source/target uploads, and duration validation through the UI; 12 regression tests pass.
- [x] Fix repeated processing across quality modes and release per-run resources.
- [x] Add on-device face detail enhancement.
- [x] Add live timeline preview and 5/10/15-second/full presets in both video modes.
- [x] Use reduced frame rates for speed/balanced exports and verify repeated real-video processing in fast and deep modes.
- [x] Reduce video blinking and filter-like flicker without changing the swapped face's sharpness: hold and motion-predict missing landmarks briefly; the deep engine keeps its original per-frame colour match and no longer blends face pixels or temporally smooths colour. 16 regression tests pass.
- [x] Lift the deep engine above InSwapper's fixed 128px generator: "მაქსიმალური" quality runs the swap crop through GFPGAN 1.4 at 512px and keeps only the restored fine detail (colour stays the swap's own, so no beauty-filter tint). Measured on the test clip: 74 ms/frame plain vs 203 ms/frame restored, full 11 s export 25 s -> 64 s with WebGPU; extra one-time 325 MB model download. Photos always get the 512px pass because they are a single frame.
- [x] Add GPEN-BFR 1024 as a photo-only HD restorer, selected automatically when the target face is at least 620px wide (below that the 1024 crop is pure upscaling and over-smooths skin). Probe on the 1033x1280 test photo (278px face): plain 97 ms / 512 205 ms / 1024 484 ms, and 1024 was visibly softer on skin with a redder eyelid crease, so it stays off for small faces. Video never uses it: 484 ms per frame would triple export time. On a 2600x3222 frame (700px face) 1024 does win: 163 / 297 / 690 ms and visibly finer lashes and skin grain. ArcFace similarity to the source identity: plain 0.9242, 512 0.9155, 1024 0.9230.
- [x] Fixed a silent model-load bug: optional downloads were destructured positionally, so requesting only the HD restorer put its bytes in the 512 slot and the pass was skipped while the UI still reported "1024". Optional jobs are now awaited separately and the end-to-end photo export matches the probe output.

# Face appearance and comparison
- [x] Add manual face-only color and lighting controls without automatic texture/grain in manual mode.
- [x] Verify manual settings on photo and short video exports in both local engines; ten regression tests pass.
- [x] Compare Cloud AI and Browser AI using available test photos and a half-second video; explain Cloud video fallback and photo expression differences.