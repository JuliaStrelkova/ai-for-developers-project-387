import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // e2e runs its own backend and points the proxy at it; `vite preview` reuses this proxy.
      '/api': process.env.API_URL ?? 'http://localhost:8080',
    },
  },
})
