import { defineConfig } from "vite";
import { licenses } from "./src/engine/licenses.ts";

export default defineConfig({
  plugins: [
    {
      name: "license-notices",
      apply: "build",
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "licenses.txt", source: licenses() });
      },
    },
  ],
  base: "./",
  worker: { format: "es" },
  optimizeDeps: {
    include: [
      "mediabunny",
      "@mediabunny/aac-encoder",
      "@huggingface/transformers",
      "@ricky0123/vad-web/dist/models/silero",
      "onnxruntime-web/webgpu",
    ],
  },
});
