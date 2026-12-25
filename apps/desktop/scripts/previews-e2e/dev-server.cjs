// A stand-in dev server: `node dev-server.cjs <name> <port>`. Says who it is on
// every path, so a test can tell which machine answered. Also listens on
// port + 1, as an API a page calls without anyone having opened that port.
const crypto = require('node:crypto')
const http = require('node:http')
const [name, portArg] = process.argv.slice(2)
const port = Number(process.env.PORT || portArg)
let version = 1
let hits = 0
const sockets = new Set()

const frame = (text) => Buffer.concat([Buffer.from([0x81, text.length]), Buffer.from(text)])

const page = () => `<!doctype html><title>${name} v${version}</title><h1>served by ${name} v${version}</h1><p id="log"></p>
<a href="/popup" target="_blank">popup</a>
<script>
  window.results = {}
  const socket = new WebSocket('ws://localhost:${port}/hmr')
  socket.onopen = () => socket.send('ping')
  socket.onmessage = (event) => { if (event.data === 'reload') location.reload(); else results.socket = event.data }
  fetch('http://localhost:${port}/api').then((r) => r.text()).then((text) => { results.absolute = text })
  fetch('http://localhost:${port + 1}/api').then((r) => r.text()).then((text) => { results.otherPort = text }, () => { results.otherPort = 'refused' })
</script>`

function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname !== '/hits') hits++
  res.setHeader('access-control-allow-origin', '*')
  switch (url.pathname) {
    case '/api': return res.end(`api of ${name}`)
    case '/hits': return res.end(String(hits))
    case '/login':
      res.writeHead(302, { location: `http://localhost:${port}/whoami`, 'set-cookie': `user=${name}; HttpOnly; Path=/` })
      return res.end()
    case '/whoami': return res.end(`<title>whoami</title>${name} sees cookie [${req.headers.cookie ?? ''}] host [${req.headers.host}]`)
    case '/away': res.writeHead(302, { location: `http://127.0.0.1:${port}/whoami` }); return res.end()
    case '/change':
      version++
      for (const socket of sockets) socket.write(frame('reload'))
      return res.end(`v${version}`)
    case '/flood': {
      const chunk = Buffer.alloc(256 * 1024, 0x61)
      const write = () => { while (res.write(chunk)); res.once('drain', write) }
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      return write()
    }
    default:
      res.setHeader('content-type', 'text/html')
      return res.end(page())
  }
}

function upgrade(req, socket) {
  const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  sockets.add(socket)
  socket.on('error', () => {})
  socket.on('close', () => sockets.delete(socket))
  socket.on('data', (data) => {
    if ((data[0] & 0x0f) === 8) return socket.end()
    const length = data[1] & 0x7f
    const mask = data.subarray(2, 6)
    const text = Buffer.from(data.subarray(6, 6 + length)).map((byte, i) => byte ^ mask[i % 4]).toString()
    socket.write(frame(`${name} heard ${text}`))
  })
}

for (const listenPort of [port, port + 1]) {
  // Both families, as real dev servers do.
  const server = http.createServer(handle)
  server.on('upgrade', upgrade)
  server.on('error', (error) => { console.error(error.message); process.exit(1) })
  server.listen(listenPort, () => console.log(`${name} ready on http://localhost:${listenPort}`))
}
