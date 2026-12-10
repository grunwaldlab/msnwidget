import { defineConfig } from "vitepress";

export default defineConfig({
  title: "msnwidget",
  description: "Interactive genomic minimum spanning network visualization",
  base: "/msnwidget/",
  cleanUrls: true,
  themeConfig: {
    nav: [
      { text: "Home", link: "/" },
      { text: "Guide", link: "/guide/getting-started" },
      { text: "API", link: "/api/" },
    ],
    sidebar: {
      "/guide/": [
        {
          text: "Guides",
          items: [
            { text: "Getting started", link: "/guide/getting-started" },
            { text: "Installation and embedding", link: "/guide/installation" },
            { text: "Data and metadata", link: "/guide/data-and-metadata" },
            { text: "Measures and clustering", link: "/guide/measures-and-clustering" },
            { text: "Interactions and export", link: "/guide/interactions-and-export" },
            { text: "Examples", link: "/guide/examples" },
          ],
        },
      ],
      "/api/": [
        {
          text: "API reference",
          items: [{ text: "JavaScript API", link: "/api/" }],
        },
      ],
    },
    socialLinks: [{ icon: "github", link: "https://github.com/grunwaldlab/msnwidget" }],
    search: { provider: "local" },
    footer: {
      message: 'Bundled dependency notices are available in <a href="/msnwidget/widget/THIRD_PARTY_LICENSES.md">THIRD_PARTY_LICENSES.md</a>.',
      copyright: "Copyright © grunwaldlab",
    },
  },
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/msnwidget/favicon.svg" }],
  ],
});
