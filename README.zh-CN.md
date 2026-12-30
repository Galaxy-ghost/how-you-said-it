<p align="center">
  <a href="https://galaxy-ghost.github.io/how-you-said-it/">
    <img src="docs/how-you-said-it.webp" alt="《活死人之夜》里的一幕。台词 They're coming to get you, Barbara 用巨大的红字占满画面，说话的人站在字的前面。" width="100%">
  </a>
</p>

<h1 align="center">字幕的样子，由你说话的声音决定</h1>

<p align="center">
  <a href="https://galaxy-ghost.github.io/how-you-said-it/"><b>打开 How You Said It</b></a> · <a href="README.md">English</a>
</p>

一般的字幕，喊出来的话和悄悄话用的是一样的字。How You Said It 会听你的视频，按声音决定每个字母的大小。喊的词占满大半个画面，耳语只占细细一行，拖长的元音会横着拉开。画面里的人站在字的前面，所以字不会挡住脸。

它是免费的，不用注册，也不会在视频上加水印。它在浏览器里运行，视频不会离开你的电脑或手机。

## 怎么用

1. 打开一个视频，或者按住空格键说话。手边没有视频，就按首页的"Edit this film"，用自带的片段试。
2. 等它听。听出一个词，画面上就出现一个词。
3. 点一个词，改它的拼写。同一个名字会在所有出现的地方一起改，下一个视频它也记得。
4. 把词往上拉，它就更大声；往下拉，就更小声。想多露一点画面，就拖字上方的那条线。
5. 选画幅：原样、横屏、竖屏或方形。然后按"Take the video"保存。

也可以只保存声音、SRT 字幕文件，或者一张写着所有词的图。

## 声音怎么变成字

| 你的声音 | 字的样子 |
| --- | --- |
| 更响 | 更高、更粗 |
| 拖得更长 | 更宽 |
| 更低或更高 | 低音是红色，往上经过粉色，高音是淡蓝色 |
| 不说话 | 字退场，画面回来 |

每个词只和同一个视频里的其他词比，所以说话轻的人也会有"大声"的词。具体数字见[声音怎么决定字形](docs/type.md)（英文）。

## 它会下载什么

第一次打开视频时，要下载 90 MB 的听写模型、12 MB 的找人模型，还有约 10 MB 运行它们的代码。竖屏视频要另外下载一个 12 MB 的模型。模型来自 Hugging Face，下载后留在浏览器里。你的网络如果打不开 Hugging Face，就无法听写。遇到噪音、音乐或口音，可以用"Listen harder"，它用一个 215 MB 的大模型。任何请求里都没有你的视频。

## 哪些地方还不行

- 会听错词，多半是名字，还有盖在音乐上的话。名字改一次，以后都对。
- 四个字母以内的名字（中文是四个字以内），如果出现三次或更多，只改你点的那一处。
- 几乎所有测试用的都是同一部没有音乐的黑白片。手机拍的视频、快速剪辑和长片，可能会有我们没见过的问题。
- 人太小、太糊或被挡住一半时，可能找不到，字就会盖在人身上。
- 有些镜头里，头发边缘比较毛糙。
- 界面只有英文。Whisper 能听的语言都能出字幕，但阿拉伯文、印地文、泰文这类连写的文字还没有母语者检查过。
- 生僻汉字和 emoji 会显示成空心的 O。
- 我们只在 Linux 的 Chromium 里测过，没有测过 Safari、Firefox 和真实手机。
- 浏览器要能编码 H.264 才能保存视频。打开文件时它就会检查。

## 在自己电脑上运行

需要 Node.js 24 或更新的版本。

```sh
git clone https://github.com/Galaxy-ghost/how-you-said-it.git
cd how-you-said-it
npm install
npm run dev
```

| 文件夹 | 内容 |
| --- | --- |
| `src/engine` | 读文件、听写、测量声音、找人、写出 MP4 |
| `src/type` | 用 WebGL2 排字和画字 |
| `src/page` | 页面 |
| `public/fonts` | Whisper 能听的各种语言的字体，切成了小文件 |

每个函数的说明见[引擎文档](docs/engine.md)（英文）。

## 参与

最有用的是一个出了问题的视频。如果字盖住了脸，或者喊出来的词反而很小，请[提一个 issue](https://github.com/Galaxy-ghost/how-you-said-it/issues/new)，附上截图和视频里的时间。

提交代码之前，请运行 `npm run check` 和 `npm run build`。

## 许可

代码采用 [MIT 许可](LICENSE)。字体是 [Anybody](https://github.com/Etcetera-Type-Co/Anybody)、Roboto Flex 和 Noto，采用 SIL Open Font License。听写模型是 [Whisper](https://github.com/openai/whisper)（MIT），找人的模型是 [PP-HumanSeg](https://github.com/PaddlePaddle/PaddleSeg/tree/release/2.9/contrib/PP-HumanSeg)（Apache-2.0）。写出 AAC 声音的代码包含 FFmpeg（LGPL-2.1）。其余的许可声明在构建时写进 `licenses.txt`。首页的片段来自《活死人之夜》（1968），属于公有领域。
