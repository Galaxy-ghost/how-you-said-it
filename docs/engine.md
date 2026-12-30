# Caption engine

Use a secure origin or localhost. Times are seconds from the start of the file. Audio and video stay in the browser.

## Input and speech

1. Call `await openSource(file)`. Show `reason` if present. Check `hasAudio` before offering transcription or extraction. A silent video can still be saved. Width and height describe the upright picture.
2. Call `await readSamples(source, signal?)` for mono 16 kHz audio.
3. Call `await listen(samples, { harder, language, signal, onProgress })` for the final `Take`. All options are optional. Download events contain `loaded` and `total` in bytes. Listen events contain `seconds` and the new raw `words`. They also include the detected or selected `language` when available. The worker requests short audio windows and leaves the original samples available for previews and retries. The final take includes saved corrections. Pass a snapshot in the optional `corrections` field when edits may happen during a listen. Omit `language` to infer it from the first speech segment or pass a Whisper language code.
4. Call `measure(samples, heard)` for an existing transcript. Each heard word supplies `text`, `start` and `end`.

`await startMic({ camera, signal, onLevel })` returns a preview `stream`, `cancel()` and `stop()`. The level callback receives linear RMS and pitch in Hz, or null for unvoiced sound. Pass the file from `await stop()` to `openSource`.

## People

Start `listen` and `findPeople(source, { signal, onProgress, onPeople })` together after reading the samples. Detection waits until active speech workers deliver their first words or finish. For silent films start detection directly. It runs in a separate worker with WebGPU or WASM. `onPeople` receives the live object once, on the first frame. `onProgress` reports a fraction. The promise resolves to that same object. Cancellation rejects with the signal reason. A missing model or unsupported runtime leaves unread frames empty and does not prevent export.

Read `people.frames` and `people.cover` again as the worker progresses. Each upright frame has a row-major grid of `cols × rows` values from 0 to 255, smoothed over about 90 ms within a shot. `cuts` holds zero-based shot starts. `fps` is nominal. Use `people.frameAt(t)` to index the coverage grid and `people.timeAt(frame)` to recover the presentation time. The frame index is −1 before the first frame and stays on the last frame after it ends.

`people.timeAt(people.frames)` returns the exclusive end of the last frame read, or zero before any frame arrives. Use `people.frameAt(t) >= 0 && t < people.timeAt(people.frames)` to check coverage. For a video, detection has reached the end when `people.frames > 0 && people.timeAt(people.frames) + 0.000001 >= source.videoEnd`. This allows for timestamp rounding to microseconds. The audio may continue after the last picture. Avoid estimating a frame's duration from `fps`.

Use `people.cutout(t)` for the actual presentation time, including on variable-rate film. It returns null for unread frames and frames with no confident person. Stretch the single-channel `alpha` mask from its own dimensions to the original upright frame before applying the painter's crop. Edges are at model resolution. Small, obscured or blurred figures can disappear.

`packPeople(people)` makes a binary Blob from the detected film. `await unpackPeople(blob)` restores its timestamps, run-length encoded masks and coverage without loading a model. Keep it with that exact film.

The worker downloads one 12.21 MB [ONNX conversion](https://huggingface.co/clickup/pp-humansegv2-lite-onnx/tree/038128d0f16f3fc21bd775409e817b5e90786d15) of PaddlePaddle's [PP-HumanSeg V2 Lite](https://github.com/PaddlePaddle/PaddleSeg/tree/release/2.9/contrib/PP-HumanSeg) under [Apache-2.0](https://github.com/PaddlePaddle/PaddleSeg/blob/release/2.9/LICENSE). It uses `model-320x192.onnx` above a 1.2 width-to-height ratio and `model.onnx` (192 × 192) otherwise. Both share the same ONNX Runtime WASM asset as speech. The Cache API stores each downloaded shape under its pinned URL and removes older revisions. Without cache access, detection needs a network connection.

## Editing

`correct(take, wordId, newText)` returns a new `take`, `changedIds`, `similarIds` and an optional `correction`. Pass `true` as the fourth argument to change only this occurrence without learning a rule. Call `rememberCorrection(correction)` when the correction is present. Call `listCorrections()` to read learned pairs and `forgetCorrection(heard)` to remove one. Use `applyCorrections(take, rules)` for a transcript supplied by the page.

Matching ignores letter case and punctuation at the edges. Edits stay local for the existing English common words, uncapitalized Latin words of up to three letters, and words of up to four graphemes in any script heard at least three times and in at least 1% of the recognized words. Other exact matches change together. Similar sounds are suggestions only.

To join two words, edit the first. The engine includes the next word if the gap is under 450 ms and the replacement sounds like both words together. To split a word, enter spaces. The first part keeps the original ID and hearing. Continuations have new IDs and an empty `heard`. The group keeps its start and end. A separate edit to a continuation preserves that part and its timing when the first part changes.

## Saving

`await saveVideo(source, take, painter, options?)` and `await saveSound(source, options?)` return a `File`. Supply an optional `signal`, `onProgress(fraction)` and `handle`. A file handle writes directly to the destination. Otherwise the returned file uses private browser storage until the next media save in this tab or until the page closes. Finish reading the file before the next save. A Web Lock protects each live file while other tabs clean up abandoned exports at startup. Without writable private storage or Web Locks, the engine buffers the export in memory. Use `soundExtension(source)` when choosing a destination. Sound extraction copies the original track. `saveSubtitles(take)` returns an SRT file synchronously.

`shapes(source)` in `source.ts` lists the sizes that passed an H.264 test encode at opening. Each has `name`, `width` and `height`. The default is the first available, normally `film` at the upright source size. `wide` (16:9), `tall` (9:16) and `square` fit within the picture unless the short side would fall below 720 pixels. Sound-only input starts at 1080 × 1920 and 30 fps. Odd dimensions round down to even.

Pass `{ size, people }` in the video options. Custom sizes outside the offered list get a test encode before writing. The writer calls `painter.resize(width, height)` and `painter.draw(t, frame, take, people)`. The painter crops the complete upright frame to its output size. Audio-only frames and omitted people are null. Saving never waits for people. To include all detections, pass the completed result.

MP4 contains upright H.264 without rotation metadata. Opening also tests the audio path with actual input. AAC packets are copied. Other audio is encoded to 48 kHz mono or stereo AAC using WebCodecs when available. If needed the engine loads [@mediabunny/aac-encoder](https://github.com/Vanilagy/mediabunny/tree/main/packages/aac-encoder) (MPL-2.0, bundled FFmpeg LGPL-2.1-or-later). The build generates `licenses.txt` with the source URLs, full license texts, and FFmpeg rebuild and replacement instructions. Distribute this file alongside `index.html`. When upgrading ONNX Runtime or vad-web, copy the matching upstream notices into `public/licenses/` because their npm packages omit them. Allow blob workers and WebAssembly in the page's content security policy. The encoder targets 0.15 bits per output pixel per frame, bounded to 0.5–50 Mbit/s. Opening checks WebGL texture and renderbuffer limits when available. It cannot predict available graphics memory at save time, damage later in a file, loss of the encoder, or lack of storage.

## Local verification

Run `npm run check`, `npm run build` and `npm test`. Tests use Chromium at `/usr/bin/chromium`, ffmpeg, ffprobe, the scene in `.audit/design/shared` and the pinned models in `.audit/engine/models`. Keep both ONNX variants under `.audit/engine/models/clickup/pp-humansegv2-lite-onnx/`. Set `MODEL_PATH` to override the test server URL prefix. For local development, `VITE_MODEL_PATH=/.audit/engine/models/ npm run dev` serves the same weights. The normal build downloads the pinned revisions from Hugging Face and uses the browser cache.

## Static site

Run `npm run build` and publish the contents of `dist/` under `/how-you-said-it/`. Put the social preview image in `public/docs/how-you-said-it.png` before the build. The published URL ends in `/how-you-said-it/docs/how-you-said-it.png`.

The demo pairs the public-domain clip from *Night of the Living Dead* (1968) with a corrected, measured transcript and masks for the 720p encode. Opening the page needs no model. The first transcription and person detection fetch their pinned models.

Run `APP_SHOTS=1 node --test test/app.test.mjs` for desktop and touch screenshots in `.audit/app/`. The test uses a headless Chromium build with Vulkan, a fake microphone fed by the clip, and a fake camera.
