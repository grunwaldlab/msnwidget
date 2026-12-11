import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: './',
  build: mode === 'library' ? {
    outDir: 'dist-lib',
    copyPublicDir: false,
    minify: 'terser',
    license: { fileName: 'THIRD_PARTY_LICENSES.md' },
    lib: { 
      entry: 'src/index.js', 
      name:'msnwidget',
      formats: ['es', 'iife', 'umd'], 
      fileName: (format) => `msnwidget.${format}.min.js`, 
      cssFileName: 'msnwidget',
    },
    rolldownOptions: {
      // The browser distributions must not depend on separately loaded npm
      // packages or chunks (notably the dynamic PDF-export imports).
      output: { codeSplitting: false },
    }
  } : {},
}));
