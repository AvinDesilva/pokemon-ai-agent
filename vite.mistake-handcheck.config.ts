import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// The Mistake hand-check page (mistake-handcheck/): one self-contained HTML file, built with `npx vite build -c vite.mistake-handcheck.config.ts`.
export default defineConfig({
  root: 'mistake-handcheck',
  plugins: [react(), viteSingleFile()],
  base: './',
  build: { outDir: '../dist-mistake-handcheck', emptyOutDir: true, chunkSizeWarningLimit: Infinity },
})
