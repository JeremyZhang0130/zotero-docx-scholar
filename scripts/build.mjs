import { build } from "esbuild";
import { cp, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "build");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const manifest = JSON.parse(await readFile(path.join(root, "addon", "manifest.json"), "utf8"));

if (pkg.version !== manifest.version) {
  throw new Error("package.json 与 addon/manifest.json 的版本必须一致");
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(root, "addon"), out, { recursive: true });
await mkdir(path.join(out, "content"), { recursive: true });

await build({
  entryPoints: [path.join(root, "src", "index.js")],
  outfile: path.join(out, "content", "plugin.js"),
  bundle: true,
  format: "iife",
  globalName: "DocxScholar",
  platform: "browser",
  target: ["firefox115"],
  sourcemap: false,
  minify: false,
  legalComments: "eof",
});

console.log(`Built ${pkg.name} ${pkg.version} -> build/`);
