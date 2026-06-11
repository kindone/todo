/**
 * Auth guards: rate limiting + CSRF origin validation.
 *
 * Rate limiter  — in-memory per-IP sliding window. Fine for single-server
 *                 single-user; no Redis needed.
 * CSRF          — Origin header check on every state-changing POST. Works
 *                 because browsers always send Origin on cross-site requests,
 *                 and our SameSite=Strict cookies + no CORS headers already
 *                 block most vectors; this is defence-in-depth.
 *
 *                 WebAuthn register/login finish are additionally protected by
 *                 the protocol itself (expectedOrigin inside verifyResponse),
 *                 but we validate Origin here too so logout and future routes
 *                 are covered without case-by-case thinking.
 */

import type { Request, Response, NextFunction } from 'express'
import { ORIGIN } from './auth.js'

// ── Rate limiter ─────────────────────────────────────────────────────────────

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()

// Sweep expired buckets every 5 minutes to prevent unbounded memory growth.
setInterval(() => {
  const now = Date.now()
  for (const [k, b] of buckets) {
    if (now > b.resetAt) buckets.delete(k)
  }
}, 5 * 60 * 1000).unref()

/**
 * Returns true (allowed) or false (limit exceeded).
 * key      — e.g. `auth:register:${ip}`
 * max      — max attempts in the window
 * windowMs — sliding window length in ms
 */
function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  const b = buckets.get(key)

  if (!b || now > b.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }

  if (b.count >= max) return false
  b.count++
  return true
}

const WINDOW_MS = 15 * 60 * 1000 // 15 minutes
const MAX_AUTH   = 10             // 10 attempts per window per IP

/**
 * Express middleware: rate-limit the route it's placed on.
 * Uses the route path + IP as the bucket key.
 */
export function rateLimit(req: Request, res: Response, next: NextFunction): void {
  const ip  = req.ip ?? 'unknown'
  const key = `${req.path}:${ip}`

  if (allow(key, MAX_AUTH, WINDOW_MS)) {
    next()
  } else {
    const retryAfter = Math.ceil(WINDOW_MS / 1000)
    res.setHeader('Retry-After', String(retryAfter))
    res.status(429).json({ error: 'Too many attempts — try again in 15 minutes' })
  }
}

// ── CSRF ─────────────────────────────────────────────────────────────────────

/**
 * Express middleware: reject POST requests whose Origin doesn't match the
 * app's own origin. Attach to every state-changing route.
 *
 * Browsers always send Origin on cross-origin POSTs. Same-origin POSTs from
 * our own SPA also send Origin. The only case with no Origin is a direct curl
 * from a terminal — we allow that explicitly so server-side scripts can hit
 * the API, but you can tighten this to `return false` if you prefer.
 */
export function csrfGuard(req: Request, res: Response, next: NextFunction): void {
  const origin  = req.headers['origin']
  const referer = req.headers['referer']

  // No origin/referer — direct server-side call (curl, scripts). Allow.
  if (!origin && !referer) {
    next()
    return
  }

  const source = origin ?? (referer ? new URL(referer).origin : '')

  if (source === ORIGIN) {
    next()
  } else {
    res.status(403).json({ error: 'CSRF validation failed' })
  }
}
