const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const browser = process.argv[2];
if (!["chrome", "firefox"].includes(browser)) {
  throw new Error("Usage: node scripts/prepare-browser-release.cjs <chrome|firefox>");
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: process.env,
    shell: /\.(cmd|bat)$/i.test(command),
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed (${result.status})`);
  }
}

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const releaseDir = path.join(root, "release");
const buildDir = path.join(root, "build");
const buildEnv = { ...process.env, INLINE_RUNTIME_CHUNK: "false" };
// Dev controls are only enabled by the explicit local *:dev build scripts.
// Force them off for store packages, even if the caller's shell enables them.
buildEnv.REACT_APP_DEV_CONTROLS = "false";

fs.mkdirSync(releaseDir, { recursive: true });
run(process.execPath, ["manifest/generate-manifests.cjs", browser]);
run(npx, ["craco", "build"], { env: buildEnv });

if (browser === "chrome") {
  run(npx, [
    "web-ext",
    "build",
    "--source-dir",
    "build",
    "--artifacts-dir",
    "release",
    "--filename",
    "chrome-extension.zip",
    "--overwrite-dest",
  ]);
  console.log(`Prepared Chrome package at ${path.join(releaseDir, "chrome-extension.zip")}`);
  process.exit(0);
}

const firefoxDir = path.join(releaseDir, "firefox");
fs.rmSync(firefoxDir, { recursive: true, force: true });
fs.cpSync(buildDir, firefoxDir, { recursive: true });

const sourceStage = path.join(releaseDir, "firefox-source");
fs.rmSync(sourceStage, { recursive: true, force: true });
fs.mkdirSync(sourceStage, { recursive: true });
for (const entry of [
  "src",
  "manifest",
  "public",
  "scripts",
  "package.json",
  "package-lock.json",
  "craco.config.ts",
  "tsconfig.json",
  "vite.config.ts",
  "README.md",
]) {
  fs.cpSync(path.join(root, entry), path.join(sourceStage, entry), {
    recursive: true,
  });
}
fs.copyFileSync(
  path.join(root, "manifest/manifest.firefox.json"),
  path.join(sourceStage, "manifest.json"),
);
run(npx, [
  "web-ext",
  "build",
  "--source-dir",
  sourceStage,
  "--artifacts-dir",
  "release",
  "--filename",
  "firefox-source.zip",
  "--overwrite-dest",
]);
fs.rmSync(sourceStage, { recursive: true, force: true });
console.log(`Prepared Firefox package at ${firefoxDir}`);
