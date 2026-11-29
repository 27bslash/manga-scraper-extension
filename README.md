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

