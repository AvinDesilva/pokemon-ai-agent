import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// `npm run build:single` makes one self-contained index.html (easy to share or host anywhere).
export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react()],
  build: mode === 'single' ? { outDir: 'dist-single' } : {},
  // The single file is opened from disk, so its links to the favicon, logo and privacy page are relative to it.
  base: mode === 'single' ? './' : '/',
  // Vitest's 5 s default stays, so a unit test that turns slow fails fast. The test files
  // that review real games raise it for themselves with vi.setConfig.
  test: { environment: 'node' },
}))
