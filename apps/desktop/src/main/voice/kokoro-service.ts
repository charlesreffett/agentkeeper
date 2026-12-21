import { execFile } from 'node:child_process'
import type { KokoroServiceStatus } from '../../shared/voice'
import { t } from '../translate'

const name = 'agentkeeper-kokoro'
const label = 'app.agentkeeper.service'
export const kokoroEndpoint = 'http://127.0.0.1:8880/v1'
export const kokoroImage = 'ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0@sha256:f54c5960c2b9387f6349080a9944f8bc7e8cdb98a4ef9238cb0b0f9ff9795f44'
const run = (args: string[], timeout = 15000, progress?: (line: string) => void): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = execFile('docker', args, { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout) => error ? reject(error) : resolve(stdout))
    let pending = ''
    const read = (chunk: Buffer) => {
      pending += chunk.toString()
      const lines = pending.split(/[\r\n]+/)
      pending = lines.pop() || ''
      for (const line of lines) {
        // Forward only Docker layer progress, never arbitrary daemon output.
        const match = line.match(/^([a-f0-9]{12}): (Downloading|Extracting|Pull complete|Already exists|Download complete)(?:\s+\[[^\]]*\])?\s*([0-9.]+[kMGT]?B\/[0-9.]+[kMGT]?B)?/i)
        if (match) progress?.(match[1] + ': ' + match[2] + (match[3] ? ' ' + match[3] : ''))
      }
    }
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)
  })

export class KokoroService {
  constructor(private execute = run) {}
  private phase?: KokoroServiceStatus['phase']
  private progress?: string
  private startedAt = 0
  private state: KokoroServiceStatus['state'] = 'missing'
  private snapshot(): KokoroServiceStatus {
    return { state: this.state, busy: this.busy, message: this.message,
      phase: this.phase, progress: this.progress,
      elapsedSeconds: this.busy ? Math.floor((Date.now() - this.startedAt) / 1000) : undefined }
  }
  private busy = false
  private message: string | undefined
  // Explicitly target a local daemon; never install on a remote Docker context.
  private async host() {
    const contexts = JSON.parse(await this.execute(['context', 'inspect']))
    const host = process.env.DOCKER_HOST || contexts[0]?.Endpoints?.docker?.Host
    if (typeof host !== 'string' || !/^(unix:\/\/|npipe:\/\/)/.test(host))
      throw Error(t('settings.voice.kokoro.localDocker'))
    await this.execute(['--host', host, 'info', '--format', '{{.ServerVersion}}'])
    return host
  }
  private async inspect(host: string) {
    const ids = (await this.execute(['--host', host, 'ps', '-aq', '--filter', 'name=^/' + name + '$'])).trim()
    if (!ids) { this.state = 'missing'; return null }
    const [container] = JSON.parse(await this.execute(['--host', host, 'inspect', ids]))
    if (container?.Config?.Labels?.[label] !== 'kokoro')
      throw Error(t('settings.voice.kokoro.conflict'))
    const bindings = container.HostConfig?.PortBindings?.['8880/tcp']
    if (container.Config.Image !== kokoroImage || bindings?.length !== 1 ||
        bindings[0].HostIp !== '127.0.0.1' || bindings[0].HostPort !== '8880')
      throw Error(t('settings.voice.kokoro.conflict'))
    this.state = container.State.Running ? 'running' : 'stopped'
    return container
  }
  async status(): Promise<KokoroServiceStatus> {
    if (this.busy) return this.snapshot()
    try {
      const host = await this.host()
      const c = await this.inspect(host)
      return this.snapshot()
    } catch {
      return { state: 'unavailable', busy: this.busy, message: this.message || t('settings.voice.kokoro.dockerUnavailable') }
    }
  }
  async action(action: 'setup' | 'start' | 'stop'): Promise<KokoroServiceStatus> {
    if (!['setup', 'start', 'stop'].includes(action) || this.busy) return this.status()
    this.busy = true
    this.phase = 'checking'
    this.startedAt = Date.now()
    this.progress = undefined
    this.message = undefined
    try {
      const host = await this.host()
      let c = await this.inspect(host)
      if (!c && action === 'setup') {
        this.phase = 'pulling'
        await this.execute(['--host', host, 'pull', kokoroImage], 20 * 60 * 1000, line => { this.progress = line })
        this.progress = undefined
        // Recheck after the download in case another instance created it.
        c = await this.inspect(host)
        if (!c) {
          this.phase = 'creating'
          await this.execute(['--host', host, 'create', '--name', name, '--label', label + '=kokoro',
            '--publish', '127.0.0.1:8880:8880', '--restart', 'no', kokoroImage])
          c = await this.inspect(host)
        }
      }
      if (!c) throw Error(t('settings.voice.kokoro.setupFirst'))
      if (action === 'stop') {
        this.phase = 'stopping'
        await this.execute(['--host', host, 'stop', c.Id], 45000)
      } else {
        this.phase = 'starting'
        if (!c.State.Running) await this.execute(['--host', host, 'start', c.Id], 45000)
        this.phase = 'waiting'
        let ready = false
        for (let attempt = 0; attempt < 60; attempt++) {
          try {
            const response = await fetch(kokoroEndpoint + '/audio/voices', { signal: AbortSignal.timeout(2000), redirect: 'error' })
            const data = await response.json()
            if (response.ok && Array.isArray(data.voices) && data.voices.length) { ready = true; break }
          } catch { /* Server may still be loading the model. */ }
          await new Promise(resolve => setTimeout(resolve, 1000))
        }
        if (!ready) throw Error(t('settings.voice.kokoro.notReady'))
      }
    } catch (error) {
      // Do not expose Docker output, environment, or paths through IPC.
      this.message = error instanceof Error && [
        t('settings.voice.kokoro.localDocker'), t('settings.voice.kokoro.conflict'),
        t('settings.voice.kokoro.setupFirst'), t('settings.voice.kokoro.notReady'),
      ].includes(error.message) ? error.message : t('settings.voice.kokoro.failed')
    } finally {
      this.busy = false
      this.phase = undefined
      this.progress = undefined
    }
    return this.status()
  }
}
export const kokoroService = new KokoroService()
