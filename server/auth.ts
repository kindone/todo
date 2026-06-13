import type { Express, Request, Response, NextFunction } from 'express'
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server'
import type { AuthenticatorTransportFuture, Base64URLString } from '@simplewebauthn/types'
import { randomBytes } from 'node:crypto'
import { getDb } from './db.js'
import { rateLimit, csrfGuard } from './guards.js'

const RP_NAME = 'Todo'
export const RP_ID = process.env.RP_ID ?? 'todo.steward.jradoo.com'
export const ORIGIN = process.env.ORIGIN ?? `https://${RP_ID}`

const SESSION_TTL_SEC = 30 * 24 * 60 * 60 // 30 days
const INVITE_TTL_MS   = 15 * 60 * 1000     // 15 minutes

// Short-lived challenge store (IP-keyed, in-memory is fine for single-user)
const challenges   = new Map<string, string>()
// One-time device registration tokens
const inviteTokens = new Map<string, number>() // token → expiresAt

// ── Cookie helpers ────────────────────────────────────────────────────────────

export function parseCookies(header?: string): Record<string, string> {
  if (!header) return {}
  const out: Record<string, string> = {}
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=')
    if (eq < 0) continue
    const k = pair.slice(0, eq).trim()
    const v = pair.slice(eq + 1).trim()
    try { out[k] = decodeURIComponent(v) } catch { out[k] = v }
  }
  return out
}

function sessionCookie(id: string): string {
  return `session=${id}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SEC}`
}

function clearSessionCookie(): string {
  return `session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`
}

// ── Session helpers ───────────────────────────────────────────────────────────

function createSession(): string {
  const id = randomBytes(32).toString('hex')
  const db = getDb()
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC
  db.prepare('INSERT INTO sessions (id, expires_at) VALUES (?, ?)').run(id, expiresAt)
  return id
}

export function isValidSession(sessionId: string | null | undefined): boolean {
  if (!sessionId) return false
  const db = getDb()
  const row = db.prepare(
    'SELECT id FROM sessions WHERE id = ? AND expires_at > unixepoch()'
  ).get(sessionId) as { id: string } | undefined
  return !!row
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const sessionId = parseCookies(req.headers.cookie)['session']
  if (isValidSession(sessionId)) {
    next()
  } else {
    res.status(401).json({ error: 'Unauthorized' })
  }
}

// ── Auth routes ───────────────────────────────────────────────────────────────

export function setupAuth(app: Express): void {
  // ── Auth check ──────────────────────────────────────────────────────────────
  app.get('/auth/me', (req, res) => {
    const sessionId = parseCookies(req.headers.cookie)['session']
    if (isValidSession(sessionId)) {
      res.json({ ok: true })
    } else {
      res.status(401).json({ ok: false })
    }
  })

  // ── Sign out ────────────────────────────────────────────────────────────────
  app.post('/auth/logout', csrfGuard, (req, res) => {
    const sessionId = parseCookies(req.headers.cookie)['session']
    if (sessionId) {
      getDb().prepare('DELETE FROM sessions WHERE id = ?').run(sessionId)
    }
    res.setHeader('Set-Cookie', clearSessionCookie())
    res.json({ ok: true })
  })

  // ── Generate invite link ────────────────────────────────────────────────────
  app.get('/auth/invite', requireAuth, (_req, res) => {
    const token     = randomBytes(24).toString('hex')
    const expiresAt = Date.now() + INVITE_TTL_MS
    inviteTokens.set(token, expiresAt)
    setTimeout(() => inviteTokens.delete(token), INVITE_TTL_MS)
    res.json({ token, expiresAt })
  })

  // ── Register begin ──────────────────────────────────────────────────────────
  app.get('/auth/register/begin', rateLimit, async (req, res) => {
    const db = getDb()
    const existingCreds = db.prepare('SELECT id FROM credentials').all() as { id: string }[]
    const sessionId     = parseCookies(req.headers.cookie)['session']
    const inviteToken   = req.query.invite as string | undefined

    // Valid invite token: consume it immediately (single-use)
    const inviteExpiry  = inviteToken ? inviteTokens.get(inviteToken) : undefined
    const hasValidInvite = !!inviteExpiry && inviteExpiry > Date.now()
    if (hasValidInvite && inviteToken) inviteTokens.delete(inviteToken)

    // Bootstrap: allow if no creds yet. After that, require session or invite.
    if (existingCreds.length > 0 && !isValidSession(sessionId) && !hasValidInvite) {
      res.status(403).json({ error: 'Must be logged in on an existing device to register a new one' })
      return
    }

    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: RP_ID,
      userName: 'user',
      userDisplayName: 'User',
      attestationType: 'none',
      excludeCredentials: existingCreds.map(c => ({
        id: c.id as Base64URLString,
        transports: ['internal', 'hybrid'] as AuthenticatorTransportFuture[],
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    })

    challenges.set(`reg:${req.ip}`, options.challenge)
    setTimeout(() => challenges.delete(`reg:${req.ip}`), 5 * 60 * 1000)

    res.json(options)
  })

  // ── Register finish ─────────────────────────────────────────────────────────
  app.post('/auth/register/finish', rateLimit, csrfGuard, async (req, res) => {
    const db = getDb()
    const key = `reg:${req.ip}`
    const expectedChallenge = challenges.get(key)
    if (!expectedChallenge) {
      res.status(400).json({ ok: false, error: 'Challenge expired — try again' })
      return
    }
    challenges.delete(key)

    try {
      const verification = await verifyRegistrationResponse({
        response: req.body,
        expectedChallenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        // We use 'preferred' not 'required', so don't reject if the
        // authenticator skips UV (e.g. security key without a PIN).
        requireUserVerification: false,
      })

      if (!verification.verified || !verification.registrationInfo) {
        res.json({ ok: false, error: 'Verification failed' })
        return
      }

      const { credential } = verification.registrationInfo
      // credential.id is a Base64URLString; publicKey is Uint8Array
      db.prepare(
        `INSERT OR REPLACE INTO credentials (id, public_key, counter, transports, device_label)
         VALUES (?, ?, ?, ?, ?)`
      ).run(
        credential.id,
        Buffer.from(credential.publicKey),
        credential.counter,
        JSON.stringify(credential.transports ?? []),
        `Device registered ${new Date().toLocaleDateString()}`
      )

      const sessionId = createSession()
      res.setHeader('Set-Cookie', sessionCookie(sessionId))
      res.json({ ok: true })
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      console.error('[auth] register error:', msg)
      res.json({ ok: false, error: msg })
    }
  })

  // ── Login begin ─────────────────────────────────────────────────────────────
  app.get('/auth/login/begin', rateLimit, async (req, res) => {
    const db = getDb()
    const creds = db.prepare('SELECT id, transports FROM credentials').all() as {
      id: string
      transports: string
    }[]

    if (creds.length === 0) {
      res.status(400).json({ error: 'No credentials — please register first' })
      return
    }

    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      allowCredentials: creds.map(c => ({
        id: c.id as Base64URLString,
        transports: JSON.parse(c.transports) as AuthenticatorTransportFuture[],
      })),
      userVerification: 'preferred',
    })

    challenges.set(`auth:${req.ip}`, options.challenge)
    setTimeout(() => challenges.delete(`auth:${req.ip}`), 5 * 60 * 1000)

    res.json(options)
  })

  // ── Login finish ────────────────────────────────────────────────────────────
  app.post('/auth/login/finish', rateLimit, csrfGuard, async (req, res) => {
    const db = getDb()
    const key = `auth:${req.ip}`
    const expectedChallenge = challenges.get(key)
    if (!expectedChallenge) {
      res.status(400).json({ ok: false, error: 'Challenge expired — try again' })
      return
    }
    challenges.delete(key)

    // Credential ID from the body is a base64url string — look it up directly
    const credId: string = req.body.id
    const cred = db.prepare('SELECT * FROM credentials WHERE id = ?').get(credId) as {
      id: string
      public_key: Uint8Array
      counter: number
      transports: string
    } | undefined

    if (!cred) {
      res.json({ ok: false, error: 'Credential not found' })
      return
    }

    try {
      // Buffer.from(blob).buffer returns the whole pool ArrayBuffer, not just our
      // slice — pass byteOffset + byteLength so the view covers only our bytes.
      const buf = Buffer.from(cred.public_key)
      const publicKey = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)

      const verification = await verifyAuthenticationResponse({
        response: req.body,
        expectedChallenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: false,
        credential: {
          id: cred.id as Base64URLString,
          publicKey,
          counter: cred.counter,
          transports: JSON.parse(cred.transports) as AuthenticatorTransportFuture[],
        },
      })

      if (!verification.verified) {
        res.json({ ok: false, error: 'Verification failed' })
        return
      }

      db.prepare('UPDATE credentials SET counter = ? WHERE id = ?').run(
        verification.authenticationInfo.newCounter,
        cred.id
      )

      const sessionId = createSession()
      res.setHeader('Set-Cookie', sessionCookie(sessionId))
      res.json({ ok: true })
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      console.error('[auth] login error:', msg)
      res.json({ ok: false, error: msg })
    }
  })
}
