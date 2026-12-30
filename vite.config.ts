import { defineConfig } from "vite";

export default defineConfig({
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
