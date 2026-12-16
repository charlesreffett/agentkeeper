import { inject, provide, type InjectionKey } from 'vue'
import { isGeneralProject } from '@shared/ipc-contract'
import { parseFileTarget, pathWithin, type FileTarget } from '@/lib/filePath'

const ROOT: InjectionKey<() => string | null | undefined> = Symbol('file link root')

/** Lets the content below turn paths inside `root` into links. */
export function provideFileLinks(root: () => string | null | undefined): void {
  provide(ROOT, root)
}

export function useFileLinks() {
  const root = inject(ROOT, () => null)

  function locate(target: FileTarget | null): FileTarget | null {
    const base = root()
    if (!target || !base || isGeneralProject(base)) return null
    const path = pathWithin(base, target.path)
    return path ? { ...target, path } : null
  }

  return { locate, find: (text: string, bare?: boolean) => locate(parseFileTarget(text, bare)) }
}
