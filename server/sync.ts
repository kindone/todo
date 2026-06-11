import type { WebSocketServer, WebSocket } from 'ws'
import * as Y from 'yjs'
import * as syncProtocol from 'y-protocols/sync'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { persistUpdate, DB_ORIGIN } from './db.js'
import { isValidSession, parseCookies } from './auth.js'

const MSG_SYNC = 0
const MSG_AWARENESS = 1
const MSG_QUERY_AWARENESS = 3

export function setupSync(wss: WebSocketServer, doc: Y.Doc): void {
  const awareness = new awarenessProtocol.Awareness(doc)

  // Broadcast doc updates to all other connected clients
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    // DB_ORIGIN means this update came from the startup replay — already persisted,
    // no need to re-write it or broadcast it to anyone.
    if (origin === DB_ORIGIN) return

    persistUpdate(update)

    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MSG_SYNC)
    syncProtocol.writeUpdate(encoder, update)
    const msg = encoding.toUint8Array(encoder)

    wss.clients.forEach(client => {
      // Don't echo back to the sender (origin is the ws instance for that client)
      if (client !== origin && (client as WebSocket).readyState === 1 /* OPEN */) {
        (client as WebSocket).send(msg)
      }
    })
  })

  // Broadcast awareness changes to all clients
  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
    const changed = [...added, ...updated, ...removed]
    if (changed.length === 0) return

    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MSG_AWARENESS)
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, changed))
    const msg = encoding.toUint8Array(encoder)

    wss.clients.forEach(client => {
      if ((client as WebSocket).readyState === 1) (client as WebSocket).send(msg)
    })
  })

  wss.on('connection', (ws: WebSocket, req) => {
    // Authenticate via session cookie
    const cookies = parseCookies(req.headers.cookie)
    if (!isValidSession(cookies['session'])) {
      ws.close(4001, 'Unauthorized')
      return
    }

    // ── Step 1: send server's state vector so client can diff ────────────────
    {
      const enc = encoding.createEncoder()
      encoding.writeVarUint(enc, MSG_SYNC)
      syncProtocol.writeSyncStep1(enc, doc)
      ws.send(encoding.toUint8Array(enc))
    }

    // ── Step 1b: send current awareness states ───────────────────────────────
    {
      const states = awareness.getStates()
      if (states.size > 0) {
        const enc = encoding.createEncoder()
        encoding.writeVarUint(enc, MSG_AWARENESS)
        encoding.writeVarUint8Array(
          enc,
          awarenessProtocol.encodeAwarenessUpdate(awareness, Array.from(states.keys()))
        )
        ws.send(encoding.toUint8Array(enc))
      }
    }

    ws.on('message', (data: Buffer) => {
      try {
        const decoder = decoding.createDecoder(new Uint8Array(data))
        const msgType = decoding.readVarUint(decoder)

        if (msgType === MSG_SYNC) {
          // readSyncMessage handles step1 (responds with step2) and step2/update (applies to doc)
          const enc = encoding.createEncoder()
          encoding.writeVarUint(enc, MSG_SYNC)
          // Pass `ws` as transactionOrigin so update broadcasts skip this sender
          syncProtocol.readSyncMessage(decoder, enc, doc, ws)
          if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc))
        } else if (msgType === MSG_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(
            awareness,
            decoding.readVarUint8Array(decoder),
            ws
          )
        } else if (msgType === MSG_QUERY_AWARENESS) {
          const enc = encoding.createEncoder()
          encoding.writeVarUint(enc, MSG_AWARENESS)
          encoding.writeVarUint8Array(
            enc,
            awarenessProtocol.encodeAwarenessUpdate(awareness, Array.from(awareness.getStates().keys()))
          )
          ws.send(encoding.toUint8Array(enc))
        }
      } catch (e) {
        console.error('[sync] message error:', e)
      }
    })

    ws.on('close', () => {
      awarenessProtocol.removeAwarenessStates(awareness, [doc.clientID], ws)
    })

    ws.on('error', (e: Error) => console.error('[sync] ws error:', e.message))
  })
}
