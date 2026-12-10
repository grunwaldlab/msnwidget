# Installation and embedding

## Current availability

`msnwidget` is **not published on npm yet**. Commands such as `npm install msnwidget` and imports from an npm CDN do not work currently. The JavaScript package lives in the `msnwidget/` subdirectory of the GitHub repository.

## Build from the repository

```sh
git clone https://github.com/grunwaldlab/msnwidget.git
cd msnwidget/msnwidget
npm ci
npm run build:lib
```

The library build creates:

- `dist-lib/msnwidget.iife.min.js` and `dist-lib/msnwidget.umd.min.js` for classic script tags;
- `dist-lib/msnwidget.es.min.js` for module-based bundlers;
- `dist-lib/msnwidget.css`, which must be included separately;
- `dist-lib/THIRD_PARTY_LICENSES.md` with notices for bundled dependencies.

The IIFE/UMD bundles include their JavaScript runtime dependencies. The classic-script bundle exposes `window.msnwidget.msnWidget`. Copy the desired JavaScript file **and** stylesheet to a location your application serves. Preserve and make the third-party notices available with redistributed bundles.

## Classic-script embed

```html
<link rel="stylesheet" href="/vendor/msnwidget.css">
<div id="network" style="width:100%;height:600px"></div>
<script src="/vendor/msnwidget.iife.min.js"></script>
<script>
  const widget = window.msnwidget.msnWidget("#network", {
    name: "Example",
    fasta: ">a\nACGT\n>b\nACGA"
  });
  widget.ready.catch(console.error);
</script>
```

Use a real height for the host element; the widget fills its host. For a local offline preview, build the library and open `msnwidget/offline-demo.html` using `file://`.

## Module/bundler embed (after npm publication)

The intended package interface is:

```js
import { msnWidget } from "msnwidget";
import "msnwidget/style.css";
```

It cannot be installed or resolved from npm until the package is published. Until then, use the built browser files above. Do not import `src/index.js` directly in a plain browser page; it imports source modules and is not a built standalone bundle.

## Local documentation

From the nested package directory, run `npm ci` and then `npm run docs:dev`. This builds the demo assets and starts VitePress. `npm run docs:build` creates a static site in `docs/.vitepress/dist`; `npm run docs:preview` previews it.
