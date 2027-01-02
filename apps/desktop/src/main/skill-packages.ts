import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { packageProviders, type PackageProvider, type SkillPackageInstall, type SkillPackagePreview } from '../shared/skill-packages'
import { InternalError, t } from './translate'

export const receipt = '.agentkeeper-package.json'
export type Write = { path: string; bytes: Buffer; executable?: boolean; hook?: boolean; previous?: Buffer }
export type Snapshot = {
  projectPath: string
  source: string
  scope: string
  plan: SkillPackagePreview
  writes: Map<PackageProvider, Write[]>
}

// Hold the exact reviewed bytes in the runtime. The renderer only submits a
// selection, never a filesystem destination or a command.
const reviews = new Map<string, Snapshot>()
export function remember(snapshot: Snapshot) {
  if (reviews.size >= 4) reviews.delete(reviews.keys().next().value!)
  const token = snapshot.plan.token
  reviews.set(token, snapshot)
  setTimeout(() => reviews.delete(token), 15 * 60_000).unref()
}

export async function exists(file: string) {
  try { await fs.lstat(file); return true } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export async function packageRegistration(dir: string): Promise<{ provider: PackageProvider; source: string } | undefined> {
  try {
    const info = JSON.parse(await fs.readFile(path.join(dir, receipt), 'utf8'))
    if (typeof info.source === 'string' && Object.hasOwn(packageProviders, info.provider)) return info
  } catch { /* standalone skill */ }
}

async function checkParents(target: string, root: string) {
  for (let dir = path.dirname(target); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (dir === root) break
    if (!await exists(dir)) continue
    if (!(await fs.lstat(dir)).isDirectory()) throw new Error(t('skills.skillsView.packageCollision', { path: dir }))
  }
}

export async function installPackage(projectPath: string, source: string, scope: string, options: SkillPackageInstall) {
  const review = reviews.get(options.token)
  if (options.approved !== true || !review || review.projectPath !== projectPath || review.scope !== scope || review.source !== source) {
    throw new Error(t('skills.skillsView.reviewExpired'))
  }
  if (!Array.isArray(options.providers) || !options.providers.length || typeof options.hooks !== 'boolean') {
    throw new InternalError('Invalid package selection')
  }
  const writes = [...new Set(options.providers)].flatMap(id => {
    const item = review.plan.providers.find(p => p.id === id)
    if (!item || item.blocked || item.conflict) throw new Error(t('skills.skillsView.reviewExpired'))
    return review.writes.get(id)!.filter(w => !w.hook || options.hooks)
  })
  reviews.delete(options.token)
  const created: Write[] = []
  const dirs = new Set<string>()
  try {
    for (const id of options.providers) {
      for (const skill of review.plan.providers.find(p => p.id === id)!.skills) {
        if (await exists(skill.path)) throw new Error(t('skills.skillsView.packageCollision', { path: skill.path }))
      }
    }
    for (const write of writes) {
      await checkParents(write.path, scope === 'project' ? projectPath : os.homedir())
      if (write.previous) {
        if (!(await fs.lstat(write.path)).isFile() || !(await fs.readFile(write.path)).equals(write.previous)) {
          throw new Error(t('skills.skillsView.reviewExpired'))
        }
      } else if (await exists(write.path)) throw new Error(t('skills.skillsView.packageCollision', { path: write.path }))
    }
    // Write hooks last so they never point into a partially installed package.
    for (const write of writes.sort((a, b) => Number(!!a.hook) - Number(!!b.hook))) {
      const parent = path.dirname(write.path)
      const first = await fs.mkdir(parent, { recursive: true })
      if (first) for (let d = parent; d.length >= first.length; d = path.dirname(d)) dirs.add(d)
      if (write.previous) {
        const tmp = write.path + '.' + randomUUID()
        try {
          await fs.writeFile(tmp, write.bytes, { flag: 'wx', mode: 0o600 })
          if (!(await fs.readFile(write.path)).equals(write.previous)) throw new Error(t('skills.skillsView.reviewExpired'))
          await fs.rename(tmp, write.path)
        } finally { await fs.rm(tmp, { force: true }) }
      } else {
        const handle = await fs.open(write.path, 'wx', write.executable ? 0o755 : 0o644)
        created.push(write)
        try { await handle.writeFile(write.bytes) } finally { await handle.close() }
        continue
      }
      created.push(write)
    }
  } catch (error) {
    for (const w of created.reverse()) {
      if (w.previous) await fs.writeFile(w.path, w.previous).catch(() => {})
      else await fs.unlink(w.path).catch(() => {})
    }
    for (const dir of [...dirs].sort((a, b) => b.length - a.length)) await fs.rmdir(dir).catch(() => {})
    throw error
  }
}
