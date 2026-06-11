import express from 'express'
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initDb, getDoc } from './db.js'
import { setupAuth } from './auth.js'
import { setupSync } from './sync.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

// ── Port from argv (required by steward mini-app protocol) ───────────────────
const port = parseInt(process.argv[2] ?? '', 10)
if (!port || isNaN(port)) {
  console.error('Usage: node dist/server/index.js <port>')
  process.exit(1)
}

// ── Initialise DB and load Yjs doc ───────────────────────────────────────────
initDb()
const doc = getDoc()

// ── Express app ──────────────────────────────────────────────────────────────
const app = express()
app.use(express.json())

// Auth routes (/auth/*)
setupAuth(app)

// Static files — dist/public/ (built by Vite)
// dist/server/index.js → dist/public/ (sibling directory)
const publicDir = resolve(__dirname, '../public')
app.use(express.static(publicDir))

// SPA fallback (everything except /auth and /sync falls through to index.html)
app.use((_req, res) => {
  res.sendFile(resolve(publicDir, 'index.html'))
})

// ── HTTP server + WebSocket ───────────────────────────────────────────────────
const server = createServer(app)

// y-websocket client connects to wss://host/sync
const wss = new WebSocketServer({ server, path: '/sync' })
setupSync(wss, doc)

server.listen(port, '127.0.0.1', () => {
  console.log(`[todo] listening on port ${port}`)
})

// ── Graceful shutdown ─────────────────────────────────────────────────────────
function shutdown() {
  console.log('[todo] shutting down…')
  wss.close()
  server.close(() => process.exit(0))
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
