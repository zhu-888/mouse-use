import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const license = await readFile("node_modules/dom-accessibility-api/LICENSE.md", "utf8");
await build({
  entryPoints: ["src/dom.js"],
  outfile: "extension/dom.js",
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome107",
  banner: { js: `/* dom-accessibility-api 0.7.1\n${license.trim()}\n*/` },
});
