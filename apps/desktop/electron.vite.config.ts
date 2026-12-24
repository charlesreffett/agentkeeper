import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

// Bundle workspace packages into main/preload. Core resolves to TypeScript
// source, while the SDK resolves to dist (refreshed by the dev/build scripts).
// Externalizing core would make Node load .ts files at runtime.
const WORKSPACE_PKGS = [
  '@agentkeeper/sdk',
  '@agentkeeper/core',
  '@agentkeeper/runtime',
  'http-proxy-agent',
  'https-proxy-agent',
]

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE_PKGS })],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          // agentkeeperd: run by the Electron binary in Node mode (ELECTRON_RUN_AS_NODE).
          agentkeeperd: resolve(__dirname, 'src/main/runtime/daemon.ts'),
          // The agentkeeperd command line: run, connect --stdio, service, admin, status.
          'agentkeeperd-cli': resolve(__dirname, 'src/main/runtime/cli.ts'),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE_PKGS })],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          'plugin-sandbox': resolve(__dirname, 'src/preload/plugin-sandbox.ts'),
        },
        // Sandboxed Electron preload scripts are loaded by a restricted
        // CommonJS runtime.  Emitting ESM here produces an .mjs file that is
        // parsed as a classic script and fails on its first `import`, leaving
        // the renderer without the contextBridge API.
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared'),
      },
    },
    plugins: [vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'webview' } } })],
    // vue-i18n's bundler build reads these; JIT compilation interprets
    // messages without eval, which the renderer CSP forbids.
    define: {
      __VUE_I18N_FULL_INSTALL__: true,
      __VUE_I18N_LEGACY_API__: false,
      __INTLIFY_PROD_DEVTOOLS__: false,
      __INTLIFY_JIT_COMPILATION__: true,
      __INTLIFY_DROP_MESSAGE_COMPILER__: false,
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/renderer/index.html'),
      },
    },
  },
})
