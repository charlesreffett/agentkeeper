import { applyCachedTheme, applyThemeToDocument } from './lib/theme'
import { migrateRuntimeStorage } from './lib/runtimeStorage'
import { DEFAULT_THEMES, deriveTheme } from '@shared/theme'
import './style.css'
import 'vue-sonner/style.css'
import '@fontsource-variable/inter'
import '@fontsource/opendyslexic/latin-400.css'
import '@fontsource/opendyslexic/latin-700.css'

if (!applyCachedTheme()) applyThemeToDocument(deriveTheme(DEFAULT_THEMES.dark, 'dark'))

// Stores read saved view state while their modules load, so it is migrated before any of them.
void window.agentkeeper.runtime.list()
  .then((runtimes) => migrateRuntimeStorage(localStorage, runtimes.map((runtime) => runtime.id)))
  .catch((error: unknown) => console.error('[storage] migration failed:', error))
  .then(() => import('./bootstrap'))
