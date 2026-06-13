import { useState } from 'react'
import {
  startRegistration,
  startAuthentication,
} from '@simplewebauthn/browser'

interface AuthPageProps {
  onAuth:       () => void
  inviteToken?: string
}

export function AuthPage({ onAuth, inviteToken }: AuthPageProps) {
  const [mode, setMode] = useState<'login' | 'register'>(inviteToken ? 'register' : 'login')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleLogin() {
    setLoading(true)
    setError(null)
    try {
      const opts = await fetch('/auth/login/begin').then(r => r.json())
      if (opts.error) {
        // No credentials — switch to register
        setMode('register')
        setError(null)
        setLoading(false)
        return
      }
      const cred = await startAuthentication({ optionsJSON: opts })
      const result = await fetch('/auth/login/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cred),
      }).then(r => r.json())
      if (result.ok) {
        onAuth()
      } else {
        setError(result.error ?? 'Sign-in failed')
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!msg.includes('cancel')) setError(msg)
    } finally {
      setLoading(false)
    }
  }

  async function handleRegister() {
    setLoading(true)
    setError(null)
    try {
      const url  = inviteToken ? `/auth/register/begin?invite=${inviteToken}` : '/auth/register/begin'
      const opts = await fetch(url).then(r => r.json())
      if (opts.error) {
        setError(opts.error)
        setLoading(false)
        return
      }
      const cred = await startRegistration({ optionsJSON: opts })
      const result = await fetch('/auth/register/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cred),
      }).then(r => r.json())
      if (result.ok) {
        onAuth()
      } else {
        setError(result.error ?? 'Registration failed')
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!msg.includes('cancel')) setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-icon">
          <svg viewBox="0 0 40 40" width="40" height="40">
            <rect width="40" height="40" rx="10" fill="#6366f1" />
            <polyline points="8,21 16,29 32,12" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h1>Todo</h1>

        {mode === 'login' ? (
          <>
            <p className="auth-hint">Use your passkey to sign in</p>
            <button className="btn-primary" onClick={handleLogin} disabled={loading}>
              {loading ? 'Waiting…' : 'Sign in with passkey'}
            </button>
            <button className="btn-ghost" onClick={() => { setMode('register'); setError(null) }}>
              Register this device
            </button>
          </>
        ) : (
          <>
            <p className="auth-hint">
              {inviteToken
                ? 'You\'ve been invited — register a passkey for this device'
                : error?.includes('Must be logged in')
                  ? 'Log in on an existing device first, then come back here to add this one.'
                  : 'Create a passkey for this device'}
            </p>
            <button className="btn-primary" onClick={handleRegister} disabled={loading}>
              {loading ? 'Waiting…' : 'Register passkey'}
            </button>
            {!inviteToken && (
              <button className="btn-ghost" onClick={() => { setMode('login'); setError(null) }}>
                ← Sign in instead
              </button>
            )}
          </>
        )}

        {error && <p className="error-msg">{error}</p>}
      </div>
    </div>
  )
}
