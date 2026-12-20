import { mkdir, writeFile, readFile } from "node:fs/promises";
import { files } from "../server/assets.mjs";
await mkdir("dist", { recursive: true });
for (const [path, [data]] of files) {
  const output =
    path === "/"
      ? data
          .toString()
          .replace(
            '<script src="/app.js">',
            '<script src="/nearby.js"></script><script src="/app.js">',
          )
      : data;
  await writeFile("dist" + (path === "/" ? "/index.html" : path), output);
}
await writeFile("dist/nearby.js", await readFile("public/js/nearby.js"));
console.log("Built DropGo for Vercel");
