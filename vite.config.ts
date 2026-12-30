import { defineConfig } from "vite";

export default defineConfig({
  worker: { format: "es" },
  optimizeDeps: {
    include: [
      "mediabunny",
      "@huggingface/transformers",
      "@ricky0123/vad-web/dist/models/silero",
      "onnxruntime-web/webgpu",
    ],
  },
});
