import { configDefaults, defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
  test: {
    environment: 'node',
    // The nested runtime package runs its own tests.
    exclude: [...configDefaults.exclude, 'runtime/**'],
    clearMocks: true,
    setupFiles: ['./src/test-setup.ts'],
  },
})
