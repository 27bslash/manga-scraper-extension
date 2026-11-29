const fs = require("fs");

const version = process.argv[2];
if (!version) throw new Error("Usage: node scripts/write-release-output.cjs <version>");
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `version=${version}\ntag=v${version}\n`,
  );
}
