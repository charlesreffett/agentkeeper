require('./background.cjs')
const { _electron } = require('playwright-core'),
  http = require('http'),
  fs = require('fs')
// Run after pnpm build from apps/desktop. No paid session or real microphone.
const assert = require('node:assert/strict')
delete process.env.ELECTRON_RENDERER_URL
const root = require('node:os').tmpdir()
const wav = Buffer.alloc(44 + 32000 * 3)
wav.write('RIFF')
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(16000, 24)
wav.writeUInt32LE(32000, 28)
wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(wav.length - 44, 40)
for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(Math.round(4000 * Math.sin(i * 0.08)), i)
let calls = 0,
  spoken = [],
  said = []
const server = http
  .createServer(async (req, res) => {
    let data = []
    for await (const b of req) data.push(b)
    if (req.url.endsWith('speech')) {
      const text = JSON.parse(Buffer.concat(data).toString()).input
      spoken.push(text)
      console.log('speech', text)
      res.setHeader('Content-Type', 'audio/wav')
      const part = Buffer.from(wav.subarray(0, 16044))
      part.writeUInt32LE(16036, 4)
      part.writeUInt32LE(16000, 40)
      res.end(part)
    } else {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ text: said.shift() ?? 'Fixture transcript ' + ++calls }))
    }
  })
  .listen(0, '127.0.0.1')
;(async () => {
  await require('node:events').once(server, 'listening')
  const profile = fs.mkdtempSync(root + '/agentkeeper-voice-'),
    endpoint = 'http://127.0.0.1:' + server.address().port
  fs.writeFileSync(
    profile + '/settings.json',
    JSON.stringify({
      voice: {
        sttEngineId: 'openai-compatible-http',
        ttsEngineId: 'openai-compatible-speech',
        engines: { 'openai-compatible-http': { endpoint }, 'openai-compatible-speech': { endpoint } },
      },
    }),
  )
  const app = await _electron.launch({
    executablePath: require(process.cwd() + '/node_modules/electron'),
    args: ['.'],
    env: { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' },
  })
  let w
  try {
    w = await app.firstWindow()
    const errors = []
    w.on('pageerror', (e) => errors.push(e.message))
    w.setDefaultTimeout(20000)
    await w.waitForFunction(() =>
      document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia._s.get('sessions'),
    )
    await w.evaluate(async (wav) => {
      window.store = document
        .querySelector('#app')
        .__vue_app__.config.globalProperties.$pinia._s.get('sessions')
      for (const key of ['local~entry', 'local~peer'])
        store.registerExternal({
          localId: key,
          sessionLocalId: 'local~fixture',
          isEntryPoint: key === 'local~entry',
          initialPrompt: 'Test',
          projectPath: null,
        })
      window.s = store.sessions['local~fixture']
      s.status = 'idle'
      s.agents.forEach((a) => (a.status = 'idle'))
      window.sent = []
      store.send = async (id, text) => {
        sent.push(text)
        s.status = 'running'
      }
      window.tracks = []
      window.playNext = true
      const ctx = new AudioContext(),
        buffer = await ctx.decodeAudioData(Uint8Array.from(atob(wav), (x) => x.charCodeAt(0)).buffer)
      // Audio hardware can take seconds to wake, so wait for the first captured frame.
      const Node = AudioWorkletNode
      window.AudioWorkletNode = class extends Node {
        constructor(...args) {
          super(...args)
          this.port.addEventListener('message', () => {
            window.playTone?.()
            window.playTone = undefined
          }, { once: true })
        }
      }
      navigator.mediaDevices.getUserMedia = async () => {
        await ctx.resume()
        const source = ctx.createBufferSource(),
          dest = ctx.createMediaStreamDestination()
        source.buffer = buffer
        const gain = ctx.createGain()
        gain.gain.value = 4
        source.connect(gain).connect(dest)
        if (playNext) {
          window.playTone = () => source.start(0, 1, 1.6)
          window.playNext = false
        }
        tracks.push(dest.stream.getTracks()[0])
        return dest.stream
      }
      location.hash = '/sessions/local~fixture'
    }, wav.toString('base64'))
    const toggle = async (label) => w.getByText(label, { exact: true }).click()
    await toggle('Start voice')
    await w.waitForFunction(() =>
      Array.from(document.querySelectorAll('textarea')).some((t) => t.value.includes('Fixture')),
    )
    assert.deepEqual(await w.evaluate(() => sent), [])
    // Spoken "send" must commit review edits rather than silently relisten.
    await w.evaluate(() => {
      const t = Array.from(document.querySelectorAll('textarea')).find((t) => t.value.includes('Fixture'))
      t.focus()
      t.setSelectionRange(t.value.length, t.value.length)
    })
    await w.keyboard.type(' edited')
    said.push('Send.')
    await w.evaluate(() => {
      window.playNext = true
      document.hasFocus = () => false
      dispatchEvent(new Event('blur'))
      document.hasFocus = () => true
      dispatchEvent(new Event('focus'))
    })
    await w.waitForFunction(() => sent.length === 1)
    assert.match(await w.evaluate(() => sent[0]), /^Fixture transcript 1\s*edited$/)
    async function reply() {
      await app.evaluate(({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents
        for (const [sessionId, agentLocalId] of [
          ['local~else', 'local~entry'],
          ['local~fixture', 'local~peer'],
          ['local~fixture', 'local~entry'],
        ])
          wc.send('session:event', {
            sessionId,
            agentLocalId,
            message: {
              uuid: crypto.randomUUID(),
              type: 'assistant',
              message: {
                role: 'assistant',
                content: [{ type: 'text', text: (sessionId + ' ' + agentLocalId + '.').replaceAll('local~', '') }],
              },
            },
          })
      })
      await w.waitForTimeout(200)
      await w.evaluate(() => (s.status = 'idle'))
    }
    await reply()
    await w.waitForTimeout(2100)
    assert.deepEqual(spoken, ['fixture entry.'])
    await w.evaluate(() => {
      document.hasFocus = () => false
      dispatchEvent(new Event('blur'))
    })
    assert(await w.evaluate(() => tracks.every((t) => t.readyState === 'ended')))
    await w.getByText('Auto-send').click()
    await w.evaluate(() => {
      window.playNext = true
      document.hasFocus = () => true
      dispatchEvent(new Event('focus'))
    })
    await w.waitForFunction(() => sent.length === 2)
    assert.equal(await w.evaluate(() => sent[1]), 'Fixture transcript 2')
    await w.evaluate(async () => {
      const { voice } = await agentkeeper.settings.get()
      await agentkeeper.settings.set({ voice: { ...voice, ttsEngineId: 'os-speech' } })
      window.utter = []
      const speak = speechSynthesis.speak.bind(speechSynthesis)
      speechSynthesis.speak = (u) => {
        utter.push(u.text)
        speak(u)
      }
    })
    await reply()
    await w.waitForTimeout(2300)
    if (await w.evaluate(() => speechSynthesis.getVoices().some((v) => v.localService)))
      assert.deepEqual(await w.evaluate(() => utter), ['fixture entry.'])
    await w.keyboard.press('Escape')
    assert(await w.evaluate(() => tracks.every((t) => t.readyState === 'ended')))
    // Holding push-to-talk must suppress the silence cutoff until keyup.
    await w.evaluate(() => { window.playNext = true })
    await toggle('Start voice')
    await w.waitForFunction(() => tracks.at(-1)?.readyState === 'live')
    await w.waitForTimeout(500)
    await w.keyboard.down('Alt')
    await w.keyboard.down('Space')
    await w.waitForTimeout(3200)
    assert.equal(calls, 2)
    await w.keyboard.up('Alt')
    await w.keyboard.up('Space')
    await w.waitForFunction(() =>
      Array.from(document.querySelectorAll('textarea')).some((t) => t.value.includes('Fixture transcript 3')),
    )
    assert.equal(await w.evaluate(() => sent.length), 2)
    await w.evaluate(() => { s.status = 'completed' })
    await w.waitForFunction(() => tracks.every(t => t.readyState === 'ended'))
    assert.equal(await w.getByText('Start voice', { exact: true }).count(), 0)
    // Dictated words must appear while the microphone is still on.
    await w.evaluate(() => { s.status = 'idle'; window.playNext = true })
    const field = w.locator('textarea').first()
    await field.fill('Note:')
    said.push('live words')
    await w.getByRole('button', { name: 'Dictate', exact: false }).first().click()
    await w.waitForFunction(() => document.querySelector('textarea').value === 'Note: live words')
    assert.equal(await w.evaluate(() => tracks.at(-1).readyState), 'live')
    said.length = 0
    said.push('final words', 'final words')
    await w.getByRole('button', { name: 'Stop dictation' }).click()
    await w.waitForFunction(() => document.querySelector('textarea').value === 'Note: final words')
    assert.deepEqual(errors, [])
    if (process.platform === 'darwin') {
      const next = app.waitForEvent('window', { timeout: 10000 })
      await app.evaluate(({ BrowserWindow }) => new Promise((resolve) => {
        const win = BrowserWindow.getAllWindows()[0]
        win.webContents.once('destroyed', () => resolve())
        win.destroy()
      }))
      await app.evaluate(({ app }) => app.emit('activate'))
      const reopened = await next
      await reopened.waitForLoadState('domcontentloaded')
      const directions = await reopened.evaluate(async () => {
        const { voice } = await agentkeeper.settings.get()
        await agentkeeper.settings.set({ voice })
        return Promise.all(['stt', 'tts'].map(async (d) => (await agentkeeper.voice.listEngines(d)).length))
      })
      assert(directions.every((count) => count > 0))
    }
    console.log('Voice conversation passed')
  } finally {
    await app.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
})()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => server.close())
