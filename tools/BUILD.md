# Building the add-on

The code is plain JavaScript: nothing is minified, bundled or downloaded, and there are no dependencies to install.

1. Install [Node.js](https://nodejs.org/) 22.2 or later. Any operating system works.
2. In the folder that holds `src` and `tools`, run:

   ```
   node tools/build.mjs
   ```

The Firefox add-on is then in `dist/firefox`, and zipped in `dist/everybodys-steam-wish-<version>-firefox.zip`. The version listed on addons.mozilla.org is in `dist/firefox-store` and `…-firefox-store.zip`: the same without `update_url`.

`tools/build.mjs` copies `src/` and changes only this for Firefox:

- `manifest.json`: adds the Firefox settings and removes the Chrome ones.
- The update notice for the Chromium zip is left out: `lib/update.js`, the lines marked `zip only` in `app.js`, `app.html` and `background.js`, and its texts in `_locales`.
