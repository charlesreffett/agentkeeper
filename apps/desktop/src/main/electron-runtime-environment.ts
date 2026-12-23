import { app, utilityProcess } from 'electron'
import { mkdirSync } from 'node:fs'
import { developmentDataPath } from './development-data-path'
import { configureRuntimeEnvironment } from './runtime/environment'
import { setWorkerLauncher } from './runtime/workers'

// Imported first by index.ts: every later module may read runtime paths, and
// the development data directory must be in place before any of them do.
const devUserDataPath = developmentDataPath({
  packaged: app.isPackaged,
  appPath: app.getAppPath(),
  userDataPath: app.getPath('userData'),
  override: process.env['AGENTKEEPER_USER_DATA_DIR'],
})
if (devUserDataPath) {
  mkdirSync(devUserDataPath, { recursive: true })
  app.setPath('userData', devUserDataPath)
  console.info(`[startup] Using development data directory: ${app.getPath('userData')}`)
}

configureRuntimeEnvironment({
  paths: { userData: app.getPath('userData'), temp: app.getPath('temp') },
  info: { version: app.getVersion(), packaged: app.isPackaged },
})

setWorkerLauncher((modulePath, serviceName) => utilityProcess.fork(modulePath, [], { serviceName }))
