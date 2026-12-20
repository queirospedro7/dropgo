import { transform } from "esbuild";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { files } from "../server/assets.mjs";
await mkdir("dist", { recursive: true });
const assets = new Map(files);
assets.set("/nearby.js", [await readFile("public/js/nearby.js")]);
for (const [path, [data]] of assets) {
  let output =
    path === "/"
      ? data
          .toString()
          .replace(
            '<script src="/app.js">',
            '<script src="/nearby.js"></script><script src="/app.js">',
          )
      : data;
  if (path.endsWith(".js") || path.endsWith(".css")) {
    // Classic scripts share top-level names across files.
    const result = await transform(data, {
      loader: path.endsWith(".css") ? "css" : "js",
      minify: true,
      target: "es2022",
    });
    if (result.warnings.length) throw Error(result.warnings[0].text);
    output = result.code;
  }
  await writeFile("dist" + (path === "/" ? "/index.html" : path), output);
}
console.log("Built Drop&Go for Vercel");
