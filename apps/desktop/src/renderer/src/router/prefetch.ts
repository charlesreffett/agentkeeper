import type { Router } from 'vue-router'
import { usePlansStore } from '@/stores/plans'
import { useCommandsDataStore } from '@/stores/commandsData'
import { useSkillsDataStore } from '@/stores/skillsData'
import { isRuntimeRef, LOCAL_RUNTIME_ID, scopeProject, scopeRef, type ProjectScope } from '@shared/runtime-identity'

/** What the page will load first. All has no list of its own, so it warms up this computer's. */
function storedScope(pageId: string): ProjectScope {
  let scope: string | null = null
  try {
    scope = localStorage.getItem(`scope.${pageId}`)
  } catch {
    scope = null
  }
  return isRuntimeRef(scope) ? scope : scopeRef(LOCAL_RUNTIME_ID, null)
}

export function installPrefetchGuard(router: Router): void {
  router.beforeEach((to) => {
    switch (to.path) {
      case '/planner': {
        const path = scopeProject(storedScope('planner'))
        if (path) usePlansStore().load(path).catch(() => {})
        break
      }
      case '/commands':
        useCommandsDataStore().load(storedScope('commands')).catch(() => {})
        break
      case '/skills':
        useSkillsDataStore().load(storedScope('skills')).catch(() => {})
        break
    }
  })
}
