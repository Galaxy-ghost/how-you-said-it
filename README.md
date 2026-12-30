<p align="center">
  <a href="https://galaxy-ghost.github.io/how-you-said-it/">
    <img src="docs/how-you-said-it.webp" alt="A scene from Night of the Living Dead. The words They're coming to get you, Barbara fill the frame in huge red letters, and the man who says them stands in front of the letters." width="100%">
  </a>
</p>

<h1 align="center">Video captions shaped by the voice that said them</h1>

<p align="center">
  <a href="https://galaxy-ghost.github.io/how-you-said-it/"><b>Open How You Said It</b></a> · <a href="README.zh-CN.md">中文</a>
</p>

Most captions give a shout and a whisper the same letters. How You Said It listens to your video and sizes every letter by the voice. A loud word takes most of the frame. A whisper gets one thin row. A vowel you hold stretches across the picture. The people in your video stand in front of the words, so the words do not cover their faces.

How You Said It is free. It has no account and puts no mark on your video. It runs in your browser, and your video never leaves your computer or phone.

## How to use it

1. Open a video, or hold the space bar and talk. To try it without a video, press "Edit this film" on the first page.
2. Wait while it listens. The words appear as it hears them.
3. Click a word to fix its spelling. A name changes everywhere it was said, and the app remembers it for your next video.
4. Pull a word up to make it louder, or down to make it quieter. To show more of the film, pull the line at the top of the words.
5. Choose the shape: as shot, wide, tall or square. Then press "Take the video".

You can also save only the sound, an SRT subtitle file, or one picture of every word in the video.

## What your voice changes

| In your voice | In the letters |
| --- | --- |
| Louder | Taller and heavier |
| Held longer | Wider |
| Lower or higher | Red for low, through pink, to pale blue for high |
| Silent | The words leave and the film comes back |

The app compares each word with the rest of your video, so a quiet speaker still gets loud words. [How voice shapes the letters](docs/type.md) has the numbers.

## What it downloads

The first video needs a 90 MB speech model, a 12 MB model that finds people, and about 10 MB of code that runs them. A tall video needs a second 12 MB model. The models come from Hugging Face and stay in your browser. If your network blocks Hugging Face, the app cannot hear the words. "Listen harder" uses a bigger speech model of 215 MB for noise, music and accents. Your video is not part of any request.

## What it does not do well

- It mishears some words, mostly names and speech over music. Fix a name once and it stays fixed.
- A name of four letters or fewer that comes up three times or more changes only where you fix it.
- Almost all our testing used one black and white film without music. Phone footage, fast cuts and long films may show problems we have not seen.
- It can miss a person who is small, blurred or half hidden. The words then cover them.
- The edge around hair is rough in some shots.
- The page is in English. Captions work in the languages Whisper hears, but no native reader has checked the Arabic, Hindi, Thai or other joined scripts.
- Rare Chinese characters and emoji appear as an open O.
- We tested it in Chromium on Linux. We have not tested Safari, Firefox, or a real phone.
- To save a video, your browser must be able to encode H.264. The app checks this when you open the file.

## Run it on your computer

You need Node.js 24 or later.

```sh
git clone https://github.com/Galaxy-ghost/how-you-said-it.git
cd how-you-said-it
npm install
npm run dev
```

| Folder | Content |
| --- | --- |
| `src/engine` | Reads the file, hears the words, measures the voice, finds the people, and writes the MP4 |
| `src/type` | Places and draws the letters in WebGL2 |
| `src/page` | The page |
| `public/fonts` | Fonts for the languages Whisper hears, cut into small files |

[The engine guide](docs/engine.md) describes each function.

## Contribute

A video that goes wrong helps most. If the words cover a face or a shout comes out small, [open an issue](https://github.com/Galaxy-ghost/how-you-said-it/issues/new) with a screenshot and the time in the video.

Before you send a pull request, run `npm run check` and `npm run build`.

## Licence

The code is under the [MIT licence](LICENSE). The letters are [Anybody](https://github.com/Etcetera-Type-Co/Anybody), Roboto Flex and Noto, under the SIL Open Font License. The speech model is [Whisper](https://github.com/openai/whisper) (MIT). The model that finds people is [PP-HumanSeg](https://github.com/PaddlePaddle/PaddleSeg/tree/release/2.9/contrib/PP-HumanSeg) (Apache-2.0). The code that writes AAC sound includes FFmpeg (LGPL-2.1). The build writes every other notice to `licenses.txt`. The film on the first page is *Night of the Living Dead* (1968), which is in the public domain.
