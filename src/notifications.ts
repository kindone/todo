import type { Todo } from './types.ts'
import { localToday } from './types.ts'

const SEEN_KEY = 'todo-notif-seen'

function getSeenIds(): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, string[]>
    return new Set(stored[localToday()] ?? [])
  } catch { return new Set() }
}

function markSeen(ids: string[]) {
  try {
    const today = localToday()
    const stored = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, string[]>
    // Keep only today's entry to avoid unbounded growth
    localStorage.setItem(SEEN_KEY, JSON.stringify({
      [today]: [...new Set([...(stored[today] ?? []), ...ids])],
    }))
  } catch {}
}

export type NotifState = NotificationPermission | 'unsupported'

export function getPermission(): NotifState {
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission
}

export async function requestPermission(): Promise<boolean> {
  if (typeof Notification === 'undefined') return false
  const result = await Notification.requestPermission()
  return result === 'granted'
}

export function checkAndNotify(todos: Todo[]) {
  if (getPermission() !== 'granted') return

  const today = localToday()
  const seen  = getSeenIds()

  const pending = todos.filter(t =>
    !t.done && t.dueDate !== null && t.dueDate <= today && !seen.has(t.id)
  )
  if (pending.length === 0) return

  markSeen(pending.map(t => t.id))

  const overdueCount = pending.filter(t => t.dueDate! < today).length
  const todayCount   = pending.filter(t => t.dueDate === today).length

  const title = pending.length === 1
    ? pending[0].title
    : `${pending.length} tasks need attention`

  const parts: string[] = []
  if (todayCount > 0)   parts.push(`${todayCount} due today`)
  if (overdueCount > 0) parts.push(`${overdueCount} overdue`)

  try {
    new Notification(title, {
      body: parts.join(', '),
      tag: 'todo-due',
      renotify: true,
    })
  } catch {}
}
