import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: './',
  build: mode === 'library' ? {
    outDir: 'dist-lib',
    copyPublicDir: false,
    minify: 'terser',
    lib: { 
      entry: 'src/index.js', 
      name:'msnwidget',
      formats: ['es', 'iife', 'umd'], 
      fileName: (format) => `msnwidget.${format}.min.js`, 
    },
    rolldownOptions: { 
      external: ['d3', 'graphology', '@gmod/vcf', 'fflate', 'jspdf', 'svg2pdf.js'] 
    }
  } : {},
}));
