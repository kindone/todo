export type Priority  = 0 | 1 | 2 | 3
export type Filter    = 'all' | 'active' | 'done'
export type Sort      = 'manual' | 'due' | 'priority' | 'created' | 'title-asc' | 'title-desc'
export type SyncState = 'connecting' | 'synced' | 'offline'

export interface Subtask {
  id:    string
  title: string
  done:  boolean
}

export interface Todo {
  id:          string
  title:       string
  done:        boolean
  createdAt:   number
  priority:    Priority
  dueDate:     string | null
  manualOrder: number
  subtasks:    Subtask[]
  note:        string
  recur:       null | 'daily' | 'weekly' | 'monthly'
}

export interface TodoList {
  id:          string
  name:        string
  manualOrder: number
  archived?:   boolean
  groupId?:    string | null
}

export interface ListGroup {
  id:          string
  name:        string
  manualOrder: number
}

export const PRIORITY_COLOR = ['', '#3b82f6', '#f59e0b', '#ef4444'] as const
export const PRIORITY_LABEL = ['', 'Low', 'Med', 'High'] as const

export function localToday(): string {
  return new Date().toLocaleDateString('en-CA')
}

export function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export function nextRecurrence(base: string | null, recur: 'daily' | 'weekly' | 'monthly'): string {
  const b = base ?? localToday()
  if (recur === 'daily')  return addDays(b, 1)
  if (recur === 'weekly') return addDays(b, 7)
  // monthly: same day next month, clamped to last day of that month
  const [y, m, d] = b.split('-').map(Number)
  const nm = m === 12 ? 1 : m + 1
  const ny = m === 12 ? y + 1 : y
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  const clampedD = Math.min(d, lastDay)
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(clampedD).padStart(2, '0')}`
}

export function formatDue(dateStr: string): { text: string; cls: string } {
  const today = localToday()
  const [y, m, d]    = dateStr.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  const diff = Math.round((Date.UTC(y, m-1, d) - Date.UTC(ty, tm-1, td)) / 86_400_000)
  if (diff < 0)   return { text: diff === -1 ? 'Yesterday' : `${-diff}d ago`, cls: 'overdue'   }
  if (diff === 0) return { text: 'Today',    cls: 'due-today' }
  if (diff === 1) return { text: 'Tomorrow', cls: 'due-soon'  }
  if (diff <= 7)  return {
    text: new Date(Date.UTC(y, m-1, d)).toLocaleDateString('en', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }),
    cls: 'due-week',
  }
  return {
    text: new Date(Date.UTC(y, m-1, d)).toLocaleDateString('en', {
      month: 'short', day: 'numeric',
      ...(y !== ty ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    }),
    cls: '',
  }
}
