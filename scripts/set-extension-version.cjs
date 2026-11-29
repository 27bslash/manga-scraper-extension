const fs = require("fs");

const version = process.argv[2];
console.log("setting extension manifest version to: ", version);
if (!version) {
  throw new Error("Usage: node scripts/set-extension-version.cjs <version>");
}

const packagePath = "package.json";
const lockPath = "package-lock.json";
const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
packageJson.version = version;
fs.writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);

const lockJson = JSON.parse(fs.readFileSync(lockPath, "utf8"));
lockJson.version = version;
if (lockJson.packages?.[""]) lockJson.packages[""].version = version;
fs.writeFileSync(lockPath, `${JSON.stringify(lockJson, null, 2)}\n`);

// Releases publish the Firefox package; the generator also synchronizes both
// browser manifests and their shared version/site list.
process.argv[2] = undefined;
require("../manifest/generate-manifests.cjs");
fs.copyFileSync("manifest/manifest.firefox.json", "public/manifest.json");
