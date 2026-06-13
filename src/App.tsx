import { useEffect, useState } from 'react'
import { AuthPage } from './auth.tsx'
import { TodosPage } from './todos.tsx'

type AuthState = 'loading' | 'authed' | 'unauthed'

export default function App() {
  const [state, setState] = useState<AuthState>('loading')

  // Detect one-time invite token in URL (?invite=…)
  const inviteToken = new URLSearchParams(location.search).get('invite') ?? undefined

  useEffect(() => {
    fetch('/auth/me')
      .then(r => setState(r.ok ? 'authed' : 'unauthed'))
      .catch(() => setState('unauthed'))
  }, [])

  if (state === 'loading') {
    return (
      <div className="splash">
        <div className="spinner" />
      </div>
    )
  }

  if (state === 'unauthed') {
    return (
      <AuthPage
        inviteToken={inviteToken}
        onAuth={() => {
          // Strip invite token from URL after successful registration
          if (inviteToken) history.replaceState({}, '', location.pathname)
          setState('authed')
        }}
      />
    )
  }

  return <TodosPage onSignOut={() => setState('unauthed')} />
}
