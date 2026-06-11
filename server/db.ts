import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
// dist/server/ → ../../data/
const DATA_DIR = resolve(__dirname, '../../data')
const DB_PATH = resolve(DATA_DIR, 'todo.db')

let _db: DatabaseSync | null = null

export function initDb(): void {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true })
  _db = new DatabaseSync(DB_PATH)

  // WAL mode must be set via pragma (exec doesn't support value-returning pragmas)
  _db.prepare('PRAGMA journal_mode=WAL').run()

  _db.exec(`
    CREATE TABLE IF NOT EXISTS credentials (
      id           TEXT    PRIMARY KEY,
      public_key   BLOB    NOT NULL,
      counter      INTEGER NOT NULL DEFAULT 0,
      transports   TEXT    NOT NULL DEFAULT '[]',
      device_label TEXT,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id         TEXT    PRIMARY KEY,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS yjs_updates (
      seq        INTEGER PRIMARY KEY AUTOINCREMENT,
      payload    BLOB    NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
  `)
}

export function getDb(): DatabaseSync {
  if (!_db) throw new Error('DB not initialised — call initDb() first')
  return _db
}

// ── Yjs persistence ──────────────────────────────────────────────────────────

let _doc: Y.Doc | null = null

// Sentinel origin used when replaying updates from DB — lets the sync handler
// skip persisting them (they're already in the DB) and skip broadcasting them.
export const DB_ORIGIN = Symbol('db-replay')

export function getDoc(): Y.Doc {
  if (_doc) return _doc
  const db = getDb()
  _doc = new Y.Doc()
  const rows = db.prepare('SELECT payload FROM yjs_updates ORDER BY seq').all() as { payload: Uint8Array }[]
  for (const row of rows) {
    // Pass DB_ORIGIN so the sync handler ignores these replayed updates
    Y.applyUpdate(_doc, row.payload, DB_ORIGIN)
  }
  console.log(`[yjs] loaded ${rows.length} updates from DB`)
  return _doc
}

export function persistUpdate(update: Uint8Array): void {
  const db = getDb()
  db.prepare('INSERT INTO yjs_updates (payload) VALUES (?)').run(update)

  // Compact if update count gets large
  const row = db.prepare('SELECT COUNT(*) as cnt FROM yjs_updates').get() as { cnt: number }
  if (row.cnt > 500) compactDoc()
}

function compactDoc(): void {
  if (!_doc) return
  const db = getDb()
  const snapshot = Y.encodeStateAsUpdate(_doc)
  db.prepare('DELETE FROM yjs_updates').run()
  db.prepare('INSERT INTO yjs_updates (payload) VALUES (?)').run(snapshot)
  console.log('[yjs] compacted to single snapshot')
}
