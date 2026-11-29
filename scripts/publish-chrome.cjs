const fs = require("fs");
const path = require("path");

const required = [
  "CWS_PUBLISHER_ID",
  "CWS_EXTENSION_ID",
  "CWS_CLIENT_ID",
  "CWS_CLIENT_SECRET",
  "CWS_REFRESH_TOKEN",
];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing required environment variable ${name}`);
}

const itemPath = `publishers/${process.env.CWS_PUBLISHER_ID}/items/${process.env.CWS_EXTENSION_ID}`;
const apiUrl = `https://chromewebstore.googleapis.com/v2/${itemPath}`;
const uploadUrl = `https://chromewebstore.googleapis.com/upload/v2/${itemPath}:upload`;

async function responseJson(response, action) {
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { message: text };
  }
  if (!response.ok) {
    throw new Error(`${action} failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body;
}

async function main() {
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.CWS_CLIENT_ID,
      client_secret: process.env.CWS_CLIENT_SECRET,
      refresh_token: process.env.CWS_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  const token = await responseJson(tokenResponse, "Chrome Web Store token refresh");

  const zipPath = path.resolve(__dirname, "../release/chrome-extension.zip");
  const uploadResponse = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      "Content-Type": "application/zip",
    },
    body: fs.readFileSync(zipPath),
  });
  let upload = await responseJson(uploadResponse, "Chrome Web Store upload");

  for (let attempt = 0; upload.uploadState === "UPLOAD_IN_PROGRESS" && attempt < 60; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const statusResponse = await fetch(`${apiUrl}:fetchStatus`, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    upload = await responseJson(statusResponse, "Chrome Web Store upload status");
  }
  if (upload.uploadState === "UPLOAD_IN_PROGRESS") {
    throw new Error("Chrome Web Store upload did not finish within five minutes");
  }
  if (upload.uploadState && upload.uploadState !== "SUCCESS") {
    throw new Error(`Chrome Web Store upload ended in state ${upload.uploadState}`);
  }

  const publishResponse = await fetch(`${apiUrl}:publish`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ publishType: "DEFAULT_PUBLISH" }),
  });
  const published = await responseJson(publishResponse, "Chrome Web Store publish request");
  console.log("Chrome Web Store submission accepted:", published.state || published.itemId);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
