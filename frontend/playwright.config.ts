import { defineConfig, devices } from '@playwright/test'

const port = 5174
const apiPort = 8081

export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    // CI keeps the evidence of passed tests too: a person checks it against the SHA before the merge.
    screenshot: process.env.CI ? 'on' : 'off',
    trace: process.env.CI ? 'on' : 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'go -C ../backend run ./cmd/server',
      env: { PORT: String(apiPort) },
      url: `http://localhost:${apiPort}/api/health`,
    },
    {
      // Production build: a second `vite` dev server is refused while `mise run dev` runs.
      command: `vite build && vite preview --port ${port} --strictPort`,
      env: { API_URL: `http://localhost:${apiPort}` },
      url: `http://localhost:${port}`,
    },
  ],
})
