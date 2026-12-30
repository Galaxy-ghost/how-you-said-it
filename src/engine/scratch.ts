/// <reference lib="dom.asynciterable" />

const prefix = "how-you-said-it-export-";

async function openDirectory() {
  if (!navigator.locks || !navigator.storage?.getDirectory) return;
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) {
    if (!name.startsWith(prefix)) continue;
    await navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
      if (lock) await root.removeEntry(name).catch(() => {});
    });
  }
  return root;
}

const directory =
  typeof window === "undefined" ? undefined : openDirectory().catch(() => undefined);
const saved = new Set<() => Promise<void>>();

export async function clearSavedFiles() {
  await Promise.all(Array.from(saved, (remove) => remove()));
}

export async function scratchFile() {
  const root = await directory;
  if (!root || typeof globalThis.FileSystemFileHandle?.prototype.createWritable !== "function")
    return;
  const name = prefix + crypto.randomUUID();
  // Take the lock before the file becomes visible to a new tab's cleanup.
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  navigator.locks
    .request(name, () => {
      ready.resolve();
      return release.promise;
    })
    .catch(ready.reject);
  await ready.promise;
  const remove = async () => {
    saved.delete(remove);
    window.removeEventListener("pagehide", remove);
    await root.removeEntry(name).catch(() => {});
    release.resolve();
  };
  try {
    const handle = await root.getFileHandle(name, { create: true });
    window.addEventListener("pagehide", remove);
    const stream = await handle.createWritable();
    return { handle, stream, remove, keep: () => saved.add(remove) };
  } catch {
    await remove();
    return;
  }
}
