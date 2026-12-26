import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
    },
  },
  // Test komponen/hook butuh DOM palsu. Test server memakai
  // "// @vitest-environment node" di file masing-masing.
  test: {
    environment: 'jsdom',
  },
})
