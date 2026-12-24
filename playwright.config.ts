// The browser test of the site against a local Supabase (e2e/). Run it with scripts/e2e.sh, which passes the local
// database's address and keys. It builds the site against that database and serves it here.
import { defineConfig } from '@playwright/test';

const port = 4181;
const out = 'node_modules/.tmp/e2e-dist';

export default defineConfig({
  testDir: 'e2e',
  // Not *.test.ts or *.spec.ts, which `npm test` (vitest) would pick up.
  testMatch: '*.e2e.ts',
  outputDir: 'node_modules/.tmp/e2e-results',
  timeout: 90_000,
  expect: { timeout: 20_000 }, // reading a game with the engine takes seconds on a slow runner
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 1600, height: 1000 }, screenshot: 'only-on-failure' },
  webServer: {
    command: `npx vite build --outDir ${out} --emptyOutDir && npx vite preview --outDir ${out} --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    timeout: 120_000,
    // Set here, these win over a .env.local that points at the live project.
    env: { VITE_SUPABASE_URL: process.env.API_URL ?? '', VITE_SUPABASE_PUBLISHABLE_KEY: process.env.ANON_KEY ?? '' },
  },
});
