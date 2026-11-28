import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://127.0.0.1:4173', reducedMotion: 'reduce' },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:4173',
    env: { VITE_SUPABASE_URL: 'https://tempo-fixture.example', VITE_SUPABASE_ANON_KEY: 'fixture-key' },
  },
})
