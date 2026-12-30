# Caption engine

Use a secure origin or localhost. Times are seconds from the start of the file. Audio and video stay in the browser.

## Input and speech

1. Call `await openSource(file)`. Show `reason` if present. Check `hasAudio` before offering transcription or extraction. A silent video can still be saved. Width and height describe the upright picture.
2. Call `await readSamples(source, signal?)` for mono 16 kHz audio.
3. Call `await listen(samples, { harder, language, signal, onProgress })` for the final `Take`. All options are optional. Download events contain `loaded` and `total` in bytes. Listen events contain `seconds` and the new raw `words` only. The final take includes saved corrections. Omit `language` to infer it from the first speech segment or pass a Whisper language code.
4. Call `measure(samples, heard)` for an existing transcript. Each heard word supplies `text`, `start` and `end`.

`await startMic({ camera, signal, onLevel })` returns a preview `stream`, `cancel()` and `stop()`. The level callback receives linear RMS and pitch in Hz, or null for unvoiced sound. Pass the file from `await stop()` to `openSource`.

## Editing

`correct(take, wordId, newText)` returns a new `take`, `changedIds`, `similarIds` and an optional `correction`. Call `rememberCorrection(correction)` when the correction is present. Call `listCorrections()` to read learned pairs and `forgetCorrection(heard)` to remove one. Use `applyCorrections(take, rules)` for a transcript supplied by the page.

Matching ignores letter case and punctuation at the edges. English words up to three letters and the common words listed in `corrections.ts`, including "there", change only at the selected position. Other exact matches change together. Similar sounds are suggestions only.

To join two words, edit the first. The engine includes the next word if the gap is under 450 ms and the replacement sounds like both words together. To split a word, enter spaces. The first part keeps the original ID and hearing. Continuations have new IDs and an empty `heard`. The group keeps its start and end.

## Saving

`await saveVideo(source, take, painter, options?)` and `await saveSound(source, options?)` return a `File`. Supply an optional `signal`, `onProgress(fraction)` and `handle`. A file handle writes directly to the destination. Otherwise the engine uses browser storage when available. Use `soundExtension(source)` when choosing a destination. The video writer resizes the painter. A sound-only file defaults to 1080 × 1920 at 30 fps and accepts `size: { width, height }`. `saveSubtitles(take)` returns an SRT file synchronously.

## Local verification

Run `npm run check`, `npm run build` and `npm test`. Tests use Chromium at `/usr/bin/chromium`, ffmpeg, ffprobe, the scene in `.audit/design/shared` and the pinned models in `.audit/engine/models`. Set `MODEL_PATH` to override the test server URL prefix. For local development, `VITE_MODEL_PATH=/.audit/engine/models/ npm run dev` serves the same weights. The normal build downloads the pinned revisions from Hugging Face and uses the browser cache.
