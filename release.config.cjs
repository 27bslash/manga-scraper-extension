module.exports = {
  branches: ["master"],
  tagFormat: "v${version}",
  plugins: [
    "@semantic-release/commit-analyzer",
    "@semantic-release/release-notes-generator",
    [
      "@semantic-release/exec",
      {
        prepareCmd:
          "node scripts/set-extension-version.cjs ${nextRelease.version} && node scripts/write-release-output.cjs ${nextRelease.version}",
      },
    ],
    [
      "@semantic-release/git",
      {
        assets: [
          "package.json",
          "package-lock.json",
          "manifest/manifest.chrome.json",
          "manifest/manifest.firefox.json",
          "public/manifest.json",
        ],
        message:
          "chore: release ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}",
      },
    ],
    [
      "@semantic-release/github",
      {
        successComment: false,
        failComment: false,
      },
    ],
  ],
};
