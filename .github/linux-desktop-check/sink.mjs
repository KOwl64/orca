import fs from 'node:fs'
import http from 'node:http'

const port = Number(process.argv[2])
const logPath = process.argv[3]

const log = (line) => fs.appendFileSync(logPath, `${Date.now()} ${line}\n`)

const server = http.createServer((req, res) => {
  log(`HTTP_BLOCKED ${req.method} ${req.url}`)
  res.writeHead(403, { 'content-type': 'text/plain' })
  res.end('blocked by local check sink\n')
})

server.on('connect', (req, socket) => {
  log(`CONNECT_BLOCKED ${req.url}`)
  socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
  socket.destroy()
})

server.listen(port, '127.0.0.1', () => {
  log(`SINK_READY 127.0.0.1:${port}`)
})

process.on('SIGTERM', () => server.close(() => process.exit(0)))
process.on('SIGINT', () => server.close(() => process.exit(0)))
