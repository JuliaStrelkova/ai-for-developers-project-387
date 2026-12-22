import { defineConfig } from 'orval'

export default defineConfig({
  callBooking: {
    input: { target: './api/openapi.yaml' },
    output: {
      mode: 'tags-split',
      client: 'react-query',
      httpClient: 'fetch',
      target: './frontend/src/api/generated',
      schemas: './frontend/src/api/generated/model',
      clean: true,
      packageJson: './frontend/package.json',
    },
  },
})
