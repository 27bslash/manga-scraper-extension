const fs = require("fs");
const path = require("path");

const manifestDir = __dirname;
const readJson = (file) =>
  JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const writeJson = (file, value) =>
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

const packageJson = readJson(path.join(manifestDir, "../package.json"));
const supportedSites = readJson(path.join(manifestDir, "supported-sites.json"));
const apiHostPermission = "https://4sgwz3gplb.execute-api.us-east-1.amazonaws.com/*";
const target = process.argv[2];

if (target && !["chrome", "firefox"].includes(target)) {
  throw new Error("Usage: node generate-manifests.cjs [chrome|firefox]");
}

for (const browser of ["chrome", "firefox"]) {
  const manifestPath = path.join(manifestDir, `manifest.${browser}.json`);
  const manifest = readJson(manifestPath);
  manifest.version = packageJson.version;
  for (const script of manifest.content_scripts || []) {
    script.matches = [...supportedSites];
  }
  manifest.host_permissions = [apiHostPermission];

  if (browser === "chrome") {
    manifest.permissions = Array.from(
      new Set([...(manifest.permissions || []), "offscreen"]),
    );
  } else {
    // Firefox uses an event page for MV3; persistent=true is invalid here.
    manifest.background = { scripts: ["background.js"] };
  }

  writeJson(manifestPath, manifest);
  if (target === browser) {
    writeJson(path.join(manifestDir, "../public/manifest.json"), manifest);
  }
}
