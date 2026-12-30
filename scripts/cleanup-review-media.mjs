// Run with the same REVIEW_MEDIA_DIR as the app. Only expired staging batches are removed.
/* eslint-env node */
import process from "node:process";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export async function cleanupStagedReviewMedia(directory, now = Date.now()) {
  const root = path.resolve(directory, "staging");
  await mkdir(root, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[0-9a-f-]{36}$/.test(entry.name)) continue;
    const target = path.resolve(root, entry.name);
    if (path.dirname(target) !== root) throw new Error("Invalid staging directory");
    if ((await stat(target)).mtimeMs < now - 24 * 60 * 60_000) await rm(target, { recursive: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const directory = process.env.REVIEW_MEDIA_DIR;
  if (!directory || !path.isAbsolute(directory)) throw new Error("Set REVIEW_MEDIA_DIR to the app's absolute persistent storage directory.");
  cleanupStagedReviewMedia(directory).then(() => console.log("Expired review upload staging cleaned.")).catch((error) => { console.error(error); process.exitCode = 1; });
}
