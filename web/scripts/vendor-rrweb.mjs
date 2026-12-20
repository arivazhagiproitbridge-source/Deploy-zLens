// Copies the rrweb browser bundle into public/ so tracker.js can load it from OUR domain (no third-party CDN).
import fs from "node:fs";
const src = new URL("../node_modules/rrweb/dist/rrweb.umd.min.cjs", import.meta.url);
fs.copyFileSync(src, new URL("../public/rrweb.min.js", import.meta.url));
console.log("copied rrweb.min.js");
