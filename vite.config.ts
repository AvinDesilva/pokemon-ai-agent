import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// `npm run build:single` makes one self-contained index.html (easy to share or host anywhere).
export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react()],
  build: mode === 'single' ? { outDir: 'dist-single' } : {},
  // The single file is opened from disk, so its links to the favicon, logo and privacy page are relative to it.
  base: mode === 'single' ? './' : '/',
  // Many tests review real games (1–3 s each alone); on the Amplify build box, with the
  // whole suite running at once, they pass Vitest's 5 s default. One generous default
  // instead of a per-test timeout on every test that reads a real log.
  test: { environment: 'node', testTimeout: 30_000 },
}))
