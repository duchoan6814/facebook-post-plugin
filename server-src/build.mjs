import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

const out = new URL("../server/", import.meta.url).pathname;
await mkdir(out + "assets", { recursive: true });
await build({
  entryPoints: ["src/main.ts"],
  outfile: out + "main.mjs",
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  minify: true,
  legalComments: "none",
  // Một số thư viện CommonJS trong gói vẫn gọi require().
  banner: { js: "import{createRequire as __cr}from'node:module';import{fileURLToPath as __fu}from'node:url';import{dirname as __dn}from'node:path';const require=__cr(import.meta.url);const __filename=__fu(import.meta.url);const __dirname=__dn(__filename);" },
});
await copyFile("node_modules/@resvg/resvg-wasm/index_bg.wasm", out + "assets/resvg.wasm");
await copyFile("src/settings.html", out + "assets/settings.html");
