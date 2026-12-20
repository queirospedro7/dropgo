import { build, transform } from "esbuild";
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
// Generate private invitations on-device. Never send a link to a QR service.
await build({
  entryPoints: ["node_modules/qrcode/lib/browser.js"],
  bundle: true,
  format: "esm",
  minify: true,
  outfile: "dist/invite-qr.js",
  banner: {
    js:
      "/*! qrcode | " +
      (await readFile("node_modules/qrcode/license", "utf8")).replaceAll(
        "*/",
        "* /",
      ) +
      " */",
  },
});
console.log("Built DropGo for Vercel");
