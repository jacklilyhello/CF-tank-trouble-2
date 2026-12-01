import { copyFileSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "dist");
const commit = process.env.WORKERS_CI_COMMIT_SHA;
if (!/^[0-9a-f]{40}$/.test(commit ?? "")) {
  throw new Error("Workers Builds must provide a full WORKERS_CI_COMMIT_SHA.");
}

// Only public files from the original static release belong in the asset directory.
const files = [
  "404.html", "408.html", "ItCameFr0mMars.txt", "Tank Trouble 2.mp4", "Tank Trouble.mp4",
  "appmanifest.json", "data.js", "favicon.ico", "firebase.js", "frame.html", "git-update.txt",
  "icon-114.png", "icon-128.png", "icon-16.png", "icon-256.png", "icon-32.png",
  "index.html", "loading-logo.png", "multiplayer-servers.json", "news.txt", "null.html",
  "offline.appcache", "pathfind.js", "sw.js", "tank-trouble-2-cover.webp",
  "tank-trouble-2-icon.webp", "tank.jpeg", "waker.js",
];
const assetDirectories = {
  css: /\.css$/,
  fonts: /(?:\.css|\.woff2?|-OFL\.txt)$/,
  images: /\.png$/,
  js: /\.js$/,
  media: /\.(?:m4a|ogg)$/,
  "patch/cdn": /\.(?:js|css)$/,
  "patch/css": /\.css$/,
  "patch/images": /\.png$/,
  "patch/js": /\.js$/,
  "patch/json": /^(?:config|null|ping)\.json$/,
};
for (const [directory, publicNames] of Object.entries(assetDirectories)) {
  const entries = readdirSync(join(root, directory), { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && !entry.name.startsWith(".") && publicNames.test(entry.name)) {
      files.push(join(directory, entry.name));
    }
  }
}

rmSync(output, { recursive: true, force: true });
mkdirSync(output);
for (const file of files) {
  const source = join(root, file);
  const stat = lstatSync(source);
  if (!stat.isFile() || stat.size > 25 * 1024 * 1024) {
    throw new Error(`Cannot publish ${file} as a Workers static asset.`);
  }
  const destination = join(output, file);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
}

// Serve both original HTML paths directly, including the directory-style start URL.
writeFileSync(join(output, "_redirects"), "/ /index.html 200\n");
writeFileSync(join(output, "_headers"), [
  "/",
  "  Cache-Control: public, no-transform, max-age=0",
  "/*.html",
  "  Cache-Control: public, no-transform, max-age=0",
  "/appmanifest.json",
  "  Content-Type: application/manifest+json",
  "/offline.appcache",
  "  Content-Type: text/cache-manifest; charset=utf-8",
  "/version.json",
  "  Cache-Control: no-store",
  "",
].join("\n"));
writeFileSync(join(output, "version.json"), JSON.stringify({ commit }) + "\n");
console.log(`Prepared ${files.length} game files and version.json for commit ${commit}.`);
