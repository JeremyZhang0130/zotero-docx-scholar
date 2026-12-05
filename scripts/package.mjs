import archiver from "archiver";
import { createWriteStream } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const dist = path.join(root, "dist");
await mkdir(dist, { recursive: true });
const outputPath = path.join(dist, `${pkg.name}-${pkg.version}.xpi`);
const output = createWriteStream(outputPath);
const archive = archiver("zip", { zlib: { level: 9 } });

const done = new Promise((resolve, reject) => {
  output.on("close", resolve);
  archive.on("error", reject);
});
archive.pipe(output);
archive.directory(path.join(root, "build"), false);
await archive.finalize();
await done;
console.log(`Created ${outputPath}`);
