import { readFileSync } from "node:fs";
const read = (path) => readFileSync(new URL("../" + path, import.meta.url));
const files = new Map();
for (const [path, file, type] of [
  ["/", "public/index.html", "text/html"],
  ["/style.css", "public/css/style.css", "text/css"],
  ["/theme.js", "public/js/theme.js", "text/javascript"],
  ["/app.js", "public/js/app.js", "text/javascript"],
  ["/recovery.js", "public/js/recovery.js", "text/javascript"],
  ["/orbit.js", "public/js/orbit.js", "text/javascript"],
  ["/direct.js", "public/js/direct.js", "text/javascript"],
  ["/logo.svg", "public/assets/logo.svg", "image/svg+xml"],
  [
    "/font.woff2",
    "node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2",
    "font/woff2",
  ],
])
  files.set(path, [read(file), type]);
// Keep controls usable after the signalling server shuts down.
const icons = [];
for (const icon of "files image film music file-text archive check plus folder-open pause play sun moon chevron-left chevron-right laptop circle-question-mark arrow-down-up settings smartphone arrow-up-right x copy qr-code pencil inbox shield-check refresh-cw".split(
  " ",
)) {
  const encoded = read(
    "node_modules/lucide-static/icons/" + icon + ".svg",
  ).toString("base64");
  icons.push(
    '[data-i="' +
      icon +
      '"]{--icon:url(data:image/svg+xml;base64,' +
      encoded +
      ")}",
  );
}
const css = files.get("/style.css");
css[0] = Buffer.concat([css[0], Buffer.from(icons.join("\n"))]);
export { files };
