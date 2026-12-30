import { mkdtempSync, rmSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer } from "vite";

// Concurrent test processes must not invalidate one another's optimized worker imports.
const cacheDir = mkdtempSync("node_modules/.vite-engine-");
process.on("exit", () => rmSync(cacheDir, { recursive: true, force: true }));

export async function browser(run, args = []) {
  const server = await createServer({
    cacheDir,
    logLevel: "error",
    define: {
      "import.meta.env.VITE_MODEL_PATH": JSON.stringify(
        process.env.MODEL_PATH ?? "/.audit/engine/models/",
      ),
    },
    server: { host: "127.0.0.1", port: 0, hmr: false },
  });
  try {
    await server.listen();
    const browser = await chromium.launch({
      executablePath: "/usr/bin/chromium",
      headless: true,
      args: [
        "--enable-unsafe-webgpu",
        "--enable-features=Vulkan,WebGPU",
        "--use-angle=vulkan",
        "--ignore-gpu-blocklist",
        "--disable-accelerated-video-decode",
        ...args,
      ],
    });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.on("console", (m) => {
        if (m.type() === "error" || process.env.DEBUG_ENGINE)
          console.log(m.type(), m.text().slice(0, 1500));
      });
      page.on("pageerror", console.error);
      await page.goto(server.resolvedUrls.local[0]);
      await run(page);
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}
