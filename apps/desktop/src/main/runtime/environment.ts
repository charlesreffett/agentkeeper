export interface RuntimePaths {
  userData: string
  temp: string
}

export interface RuntimeInfo {
  version: string
  packaged: boolean
}

export interface RuntimeEnvironment {
  paths: RuntimePaths
  info: RuntimeInfo
}

let environment: RuntimeEnvironment | null = null

export function configureRuntimeEnvironment(next: RuntimeEnvironment): void {
  environment = { paths: { ...next.paths }, info: { ...next.info } }
}

function current(): RuntimeEnvironment {
  if (!environment) throw new Error('Runtime environment used before configureRuntimeEnvironment()') // i18n-ignore: startup-order bug, never shown to users
  return environment
}

export function runtimePaths(): RuntimePaths {
  return current().paths
}

export function runtimeInfo(): RuntimeInfo {
  return current().info
}
