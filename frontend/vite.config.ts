/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:3000' } },
  test: {
    environment: 'jsdom',
    globals: true,
    testTimeout: 20_000, // user-event typing into the 20-field school year form takes ~5 s here
    setupFiles: ['./src/test/setup.ts'],
  },
})
