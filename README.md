Chrome extension that updates manga list
https://chrome.google.com/webstore/detail/reddit-manga-list/kpplaoddohoibffdmaokojdlkdkcfahp?hl=en-GB&authuser=0

## Local Chrome development

Run `npm run start:chrome` to build the Chrome extension and launch it in
Chrome with `web-ext`. The command uses a temporary Chromium profile, so it
does not change your normal Chrome profile or installed extensions.

After editing source files, run `npm run build-chrome` in another terminal.
`web-ext` watches the `build` directory and reloads the extension when the
rebuilt files change.

The browser manifests share their version from `package.json` and their site
matches from `manifest/supported-sites.json`. Edit that site list and use
`npm run move-chrome-manifest` or `npm run move-firefox-manifest` to regenerate
the browser manifests and the build manifest.

## Store releases

Push a Conventional Commit to `master` to trigger semantic-release. A `feat:`
or `fix:` commit creates the next version and GitHub release. Afterward, the
Chrome and Firefox jobs independently build and submit their packages, then
attach them to that release. A failure or missing credential for one store
does not block the other browser's job. Store review still happens after
submission.

Configure these GitHub repository secrets:

- `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` (already used by the Firefox release).
- `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, and `CWS_REFRESH_TOKEN` for an OAuth
  client with the Chrome Web Store API scope.

Configure these GitHub repository variables:

- `CWS_PUBLISHER_ID` from the Chrome Web Store Developer Dashboard.
- `CWS_EXTENSION_ID` for the existing listing (the ID in its Web Store URL).

The first Chrome Web Store upload must already exist as a listing; the API
only uploads updates to existing items. Each publishing job checks only its
own store's credentials before building and submitting.
