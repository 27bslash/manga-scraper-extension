const browser = process.argv[2];
const requiredByBrowser = {
  chrome: [
    "CWS_PUBLISHER_ID",
    "CWS_EXTENSION_ID",
    "CWS_CLIENT_ID",
    "CWS_CLIENT_SECRET",
    "CWS_REFRESH_TOKEN",
  ],
  firefox: ["AMO_JWT_ISSUER", "AMO_JWT_SECRET"],
};
if (!requiredByBrowser[browser]) {
  throw new Error("Usage: node scripts/check-release-config.cjs <chrome|firefox>");
}
const required = requiredByBrowser[browser];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Configure the ${browser} release variables/secrets: ${missing.join(", ")}`);
  process.exit(1);
}
console.log(`${browser} store publishing credentials are configured.`);
