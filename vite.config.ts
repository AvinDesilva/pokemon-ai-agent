import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// The card data (src/data/cards.json, ~820 kB minified, ~160 kB gzipped) is read synchronously all
// through the engine, so it can't be loaded lazily. It gets a chunk of its own, as do React and
// Supabase: a deploy that changes only app code leaves those chunks' file names unchanged, and
// browsers keep their copies.
const CHUNKS = [
  { name: 'cards', test: /src[\\/]data[\\/]cards\.json$/ },
  { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
  { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
]

// Vite's size warning has one limit for every chunk. This keeps its 500 kB for code and lets the
// card data alone go to 1 MB, so code that grows past 500 kB still warns.
const LIMIT_KB: Record<string, number> = { cards: 1000 }
function chunkSizeCheck(): Plugin {
  return {
    name: 'chunk-size-check',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const c of Object.values(bundle)) {
        if (c.type !== 'chunk') continue
        const kb = Buffer.byteLength(c.code) / 1000
        const limit = LIMIT_KB[c.name] ?? 500
        if (kb > limit) this.warn(`${c.fileName} is ${kb.toFixed(0)} kB after minification, over its ${limit} kB limit (vite.config.ts)`)
      }
    },
  }
}

// `npm run build:single` makes one self-contained index.html (easy to share or host anywhere).
// It is one big file by design, so it keeps no chunks and checks no sizes.
export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react(), chunkSizeCheck()],
  build: mode === 'single'
    ? { outDir: 'dist-single', chunkSizeWarningLimit: Infinity }
    : { chunkSizeWarningLimit: Infinity, rolldownOptions: { output: { codeSplitting: { groups: CHUNKS } } } },
  // The single file is opened from disk, so its links to the favicon, logo and privacy page are relative to it.
  base: mode === 'single' ? './' : '/',
  // Vitest's 5 s default stays, so a unit test that turns slow fails fast. The test files
  // that review real games raise it for themselves with vi.setConfig.
  test: { environment: 'node' },
}))
