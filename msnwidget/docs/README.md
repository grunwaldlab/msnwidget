# msnwidget documentation site

This directory contains the VitePress documentation source. Run commands from the parent package directory (`msnwidget/`):

```sh
npm ci
npm run docs:dev
npm run docs:build
npm run docs:preview
```

`docs:dev` and `docs:build` first build the library and stage the IIFE, stylesheet, and bundled third-party notices under the ignored `docs/public/widget/` directory. The source demo page is `docs/public/demo.html`. The built static site is written to `docs/.vitepress/dist/`.

The site is configured for the GitHub Pages base `/msnwidget/` and is deployed from `main` by `.github/workflows/docs.yml`.
