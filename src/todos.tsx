import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { WebsocketProvider } from 'y-websocket'
import {
  DndContext, closestCenter,
  KeyboardSensor, PointerSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, sortableKeyboardCoordinates,
  verticalListSortingStrategy, arrayMove,
} from '@dnd-kit/sortable'
import type { Todo, TodoList, ListGroup, Priority, Filter, Sort, SyncState } from './types.ts'
import { localToday, addDays, nextRecurrence } from './types.ts'
import { Sidebar } from './sidebar.tsx'
import { SortableTodoItem } from './todo-item.tsx'
import { BatchActionBar, ListPicker, PriorityPicker, SchedulePicker } from './batch.tsx'
import { checkAndNotify, getPermission, requestPermission, type NotifState } from './notifications.ts'

interface TodosPageProps { onSignOut: () => void }

export function TodosPage({ onSignOut }: TodosPageProps) {
  const [todos,          setTodos]          = useState<Todo[]>([])
  const [lists,          setLists]          = useState<TodoList[]>([])
  const [groups,         setGroups]         = useState<ListGroup[]>([])
  const [currentListId,  setCurrentListId]  = useState<string | null>(
    () => localStorage.getItem('todo-current-list')
  )
  const [sidebarOpen,    setSidebarOpen]    = useState(false)
  const [input,          setInput]          = useState('')
  const [filter,         setFilter]         = useState<Filter>('active')
  const [sort,           setSort]           = useState<Sort>(() => {
    const listId = localStorage.getItem('todo-current-list')
    return ((listId && localStorage.getItem(`todo-sort:${listId}`)) as Sort) ?? 'manual'
  })
  const [syncState,      setSyncState]      = useState<SyncState>('connecting')
  const [settingsOpen,   setSettingsOpen]   = useState(false)
  const [expandedId,     setExpandedId]     = useState<string | null>(null)
  const [editValue,      setEditValue]      = useState('')
  const [noteValue,      setNoteValue]      = useState('')
  const [canUndo,        setCanUndo]        = useState(false)
  const [canRedo,        setCanRedo]        = useState(false)
  const [focusedIdx,     setFocusedIdx]     = useState<number | null>(null)
  const [searchQuery,    setSearchQuery]    = useState('')
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null)
  const [theme,          setTheme]          = useState<'dark' | 'light'>(() => {
    const saved = (localStorage.getItem('todo-theme') as 'dark' | 'light') ?? 'dark'
    document.documentElement.setAttribute('data-theme', saved)
    return saved
  })
  const [notifPerm,      setNotifPerm]      = useState<NotifState>(getPermission)
  const [selectMode,     setSelectMode]     = useState(false)
  const [selectedIds,    setSelectedIds]    = useState<Set<string>>(new Set())
  const [listPickerOpen,  setListPickerOpen]  = useState(false)
  const [prioPickerOpen,  setPrioPickerOpen]  = useState(false)
  const [schedPickerOpen, setSchedPickerOpen] = useState(false)
  const [inviteUrl,       setInviteUrl]       = useState<string | null>(null)
  const [inviteLoading,   setInviteLoading]   = useState(false)

  const ydocRef       = useRef<Y.Doc | null>(null)
  const ylistsRef     = useRef<Y.Array<Y.Map<unknown>> | null>(null)
  const ygroupsRef    = useRef<Y.Array<Y.Map<unknown>> | null>(null)
  const ytodosRef     = useRef<Y.Array<Y.Map<unknown>> | null>(null)
  const undoRef       = useRef<Y.UndoManager | null>(null)
  const importRef     = useRef<HTMLInputElement>(null)
  const inputRef      = useRef<HTMLInputElement>(null)
  const expandedElRef = useRef<HTMLLIElement | null>(null)
  const collapseRef   = useRef<() => void>(() => {})

  collapseRef.current = () => {
    if (expandedId) {
      const arr = ytodosRef.current
      if (arr) {
        const item = arr.toArray().find(m => m.get('id') === expandedId)
        if (item) {
          const trimmed = editValue.trim()
          if (trimmed && trimmed !== item.get('title')) item.set('title', trimmed)
          // Save note
          let yText = item.get('note') as Y.Text | undefined
          if (noteValue !== (yText?.toString() ?? '')) {
            if (!yText) { yText = new Y.Text(); item.set('note', yText) }
            ydocRef.current?.transact(() => {
              yText!.delete(0, yText!.length)
              if (noteValue) yText!.insert(0, noteValue)
            })
          }
        }
      }
    }
    setExpandedId(null)
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  // ── Effect 1: Y.Doc lifetime (once) ──────────────────────────────────────
  useEffect(() => {
    const ydoc = new Y.Doc()
    ydocRef.current  = ydoc
    const yLists = ydoc.getArray<Y.Map<unknown>>('lists')
    ylistsRef.current = yLists

    const yGroups = ydoc.getArray<Y.Map<unknown>>('groups')
    ygroupsRef.current = yGroups

    function syncGroups() {
      setGroups(
        yGroups.toArray().map(m => ({
          id:          m.get('id')          as string,
          name:        m.get('name')        as string,
          manualOrder: (m.get('manualOrder') as number) ?? 1000,
        })).sort((a, b) => a.manualOrder - b.manualOrder)
      )
    }
    yGroups.observeDeep(syncGroups)
    syncGroups()

    const idb = new IndexeddbPersistence('todo-app-v1', ydoc)
    const wsProto = location.protocol === 'https:' ? 'wss' : 'ws'
    const provider = new WebsocketProvider(`${wsProto}://${location.host}`, 'sync', ydoc)
    provider.on('status', ({ status }: { status: string }) =>
      setSyncState(status === 'connected' ? 'synced' : 'connecting'))
    provider.on('connection-error', () => setSyncState('offline'))

    function syncLists() {
      const raw = yLists.toArray().map(m => ({
        id:          m.get('id')           as string,
        name:        m.get('name')         as string,
        manualOrder: (m.get('manualOrder') as number) ?? 1000,
        archived:    Boolean(m.get('archived')),
        groupId:     (m.get('groupId')     as string | null | undefined) ?? null,
      })).sort((a, b) => a.manualOrder - b.manualOrder)
      setLists(raw)
    }
    yLists.observeDeep(syncLists)

    idb.on('synced', () => {
      if (yLists.length === 0) {
        // First run — create default list and migrate legacy todos if any
        const defaultId  = crypto.randomUUID()
        const legacyArr  = ydoc.getArray<Y.Map<unknown>>('todos')
        ydoc.transact(() => {
          const lm = new Y.Map<unknown>()
          lm.set('id', defaultId); lm.set('name', 'Inbox'); lm.set('manualOrder', 1000)
          yLists.push([lm])
          if (legacyArr.length > 0) {
            const newArr = ydoc.getArray<Y.Map<unknown>>(`todos:${defaultId}`)
            legacyArr.toArray().forEach(old => {
              const nm = new Y.Map<unknown>()
              old.forEach((v, k) => nm.set(k, v))
              newArr.push([nm])
            })
            legacyArr.delete(0, legacyArr.length)
          }
        })
        setCurrentListId(defaultId)
        localStorage.setItem('todo-current-list', defaultId)
      } else {
        // Restore last-selected list
        const ids     = yLists.toArray().map(m => m.get('id') as string)
        const savedId = localStorage.getItem('todo-current-list')
        const validId = ids.find(id => id === savedId) ?? ids[0] ?? null
        setCurrentListId(validId)
        if (validId) localStorage.setItem('todo-current-list', validId)
      }
      syncLists()
    })

    return () => {
      yLists.unobserveDeep(syncLists)
      yGroups.unobserveDeep(syncGroups)
      ygroupsRef.current = null
      provider.destroy(); idb.destroy(); ydoc.destroy()
      ydocRef.current = null; ylistsRef.current = null
    }
  }, [])

  // ── Effect 2: Per-list todos (reruns on list switch) ──────────────────────
  useEffect(() => {
    if (!currentListId || !ydocRef.current) return
    const ydoc   = ydocRef.current
    const ytodos = ydoc.getArray<Y.Map<unknown>>(`todos:${currentListId}`)
    ytodosRef.current = ytodos

    const undo = new Y.UndoManager(ytodos, { captureTimeout: 500 })
    undoRef.current = undo

    function refreshUndo() {
      setCanUndo(undo.undoStack.length > 0)
      setCanRedo(undo.redoStack.length > 0)
    }
    undo.on('stack-item-added',   refreshUndo)
    undo.on('stack-item-updated', refreshUndo)
    undo.on('stack-item-popped',  refreshUndo)
    undo.on('stack-cleared',      refreshUndo)

    function syncTodos() {
      const raw: Todo[] = ytodos.toArray().map(m => ({
        id:          m.get('id')            as string,
        title:       m.get('title')         as string,
        done:        Boolean(m.get('done')),
        createdAt:   m.get('createdAt')     as number,
        priority:    ((m.get('priority')    as Priority) ?? 0),
        dueDate:     ((m.get('dueDate')     as string | null) ?? null),
        manualOrder: ((m.get('manualOrder') as number) ?? (m.get('createdAt') as number) ?? 0),
        subtasks:    ((m.get('subtasks') as Y.Array<Y.Map<unknown>> | undefined)
          ?.toArray().map(s => ({
            id:    s.get('id')    as string,
            title: s.get('title') as string,
            done:  Boolean(s.get('done')),
          })) ?? []),
        note:  ((m.get('note') as Y.Text | undefined)?.toString() ?? ''),
        recur: ((m.get('recur') as Todo['recur'] | undefined) ?? null),
      }))
      raw.sort((a, b) =>
        b.priority !== a.priority
          ? b.priority - a.priority
          : a.manualOrder - b.manualOrder
      )
      setTodos(raw)
    }

    ytodos.observeDeep(syncTodos)
    syncTodos()
    setExpandedId(null)
    setFocusedIdx(null)
    setCanUndo(false); setCanRedo(false)

    return () => {
      ytodos.unobserveDeep(syncTodos)
      undo.destroy()
      ytodosRef.current = null; undoRef.current = null
      setTodos([])
    }
  }, [currentListId])

  // Clear focus when expandedId becomes non-null
  useEffect(() => {
    if (expandedId !== null) setFocusedIdx(null)
  }, [expandedId])

  // Clear focus when filter changes
  useEffect(() => {
    setFocusedIdx(null)
  }, [filter])

  // Resolve pendingFocusId → focusedIdx
  useEffect(() => {
    if (!pendingFocusId || todos.length === 0) return
    const idx = todos.findIndex(t => t.id === pendingFocusId)
    if (idx !== -1) {
      setFocusedIdx(idx)
      setPendingFocusId(null)
    }
  }, [todos, pendingFocusId])

  // ── Theme ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('todo-theme', theme)
  }, [theme])

  // ── Sort: load per-list when list changes ─────────────────────────────────
  useEffect(() => {
    const saved = currentListId
      ? (localStorage.getItem(`todo-sort:${currentListId}`) as Sort) ?? 'manual'
      : 'manual'
    setSort(saved)
  }, [currentListId])

  // ── Notifications ─────────────────────────────────────────────────────────
  const triggerNotifCheck = useCallback(() => {
    if (notifPerm !== 'granted') return
    const ydoc = ydocRef.current
    if (!ydoc || lists.length === 0) return
    const all: Todo[] = []
    for (const list of lists) {
      ydoc.getArray<Y.Map<unknown>>(`todos:${list.id}`)
        .toArray()
        .forEach(m => all.push({
          id:          m.get('id')      as string,
          title:       m.get('title')   as string,
          done:        Boolean(m.get('done')),
          dueDate:     (m.get('dueDate') as string | null) ?? null,
          createdAt: 0, priority: 0, manualOrder: 0, subtasks: [], note: '', recur: null,
        }))
    }
    checkAndNotify(all)
  }, [notifPerm, lists])

  // Check 2s after todos/lists settle (debounced)
  useEffect(() => {
    const t = setTimeout(triggerNotifCheck, 2000)
    return () => clearTimeout(t)
  }, [todos, triggerNotifCheck])

  // Also check when tab regains focus
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') triggerNotifCheck() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [triggerNotifCheck])

  // ── Click-outside → collapse ──────────────────────────────────────────────
  useEffect(() => {
    if (!expandedId) return
    function onMouseDown(e: MouseEvent) {
      if (expandedElRef.current && !expandedElRef.current.contains(e.target as Node))
        collapseRef.current()
    }
    const t = setTimeout(() => document.addEventListener('mousedown', onMouseDown), 50)
    return () => { clearTimeout(t); document.removeEventListener('mousedown', onMouseDown) }
  }, [expandedId])

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const isInput = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      const mod = e.metaKey || e.ctrlKey

      // Undo/redo always handled
      if (isInput && mod) {
        if (e.key === 'z' && !e.shiftKey)        { e.preventDefault(); undoRef.current?.undo() }
        else if (e.key === 'z' || e.key === 'y') { e.preventDefault(); undoRef.current?.redo() }
        return
      }
      if (mod) {
        if (e.key === 'z' && !e.shiftKey)        { e.preventDefault(); undoRef.current?.undo() }
        else if (e.key === 'z' || e.key === 'y') { e.preventDefault(); undoRef.current?.redo() }
        return
      }

      // Navigation shortcuts — skip when input focused or expanded
      if (isInput) return
      if (expandedId) return

      setFocusedIdx(prev => {
        // We need access to visible inside the updater.
        // Use a ref or compute inline — compute inline since state is captured.
        return prev // placeholder; handled below
      })

      // We handle navigation outside setState so we can read `visible`
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault()
        setFocusedIdx(prev => {
          const visCount = document.querySelectorAll('.todo-list .todo-item').length
          if (visCount === 0) return prev
          if (prev === null) return 0
          return Math.min(prev + 1, visCount - 1)
        })
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault()
        setFocusedIdx(prev => {
          if (prev === null) return 0
          return Math.max(prev - 1, 0)
        })
      } else if (e.key === 'Escape') {
        if (selectMode) { exitSelectMode(); return }
        setFocusedIdx(null)
      }
      // Other shortcuts need current focusedIdx — handled in a separate effect
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedId, selectMode])

  // ── Action shortcuts that need focusedIdx ────────────────────────────────
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const isInput = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if (isInput) return
      if (expandedId) return
      if (e.metaKey || e.ctrlKey) return

      if (focusedIdx === null) return

      if (e.key === 'Enter' || e.key === 'e') {
        e.preventDefault()
        // Need to read visible todos — use the DOM or state
        // We'll dispatch a custom event to avoid closure issues
        const items = document.querySelectorAll<HTMLLIElement>('.todo-list .todo-item:not(.expanded)')
        const el = items[focusedIdx]
        if (el) el.click()
      } else if (e.key === ' ') {
        e.preventDefault()
        // Find the todo at focusedIdx in visible
        const items = document.querySelectorAll<HTMLLIElement>('.todo-list .todo-item:not(.expanded)')
        const el = items[focusedIdx]
        if (el) {
          const checkBtn = el.querySelector<HTMLButtonElement>('.check-btn')
          checkBtn?.click()
        }
      } else if (e.key === 'x') {
        e.preventDefault()
        const items = document.querySelectorAll<HTMLLIElement>('.todo-list .todo-item:not(.expanded)')
        const el = items[focusedIdx]
        if (el) {
          const delBtn = el.querySelector<HTMLButtonElement>('.del-hover-btn')
          delBtn?.click()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [expandedId, focusedIdx])

  // ── Mutations ─────────────────────────────────────────────────────────────
  const addTodo = useCallback(() => {
    const title = input.trim()
    const arr   = ytodosRef.current
    if (!title || !arr) return
    const maxOrder = arr.toArray().reduce((mx, m) => Math.max(mx, (m.get('manualOrder') as number) ?? 0), 0)
    const nm = new Y.Map<unknown>()
    nm.set('id',          crypto.randomUUID())
    nm.set('title',       title)
    nm.set('done',        false)
    nm.set('createdAt',   Date.now())
    nm.set('priority',    0)
    nm.set('dueDate',     null)
    nm.set('manualOrder', maxOrder + 1000)
    nm.set('recur',       null)
    arr.push([nm])
    setInput('')
    inputRef.current?.focus()
  }, [input])

  const toggleTodo = useCallback((id: string) => {
    const item = ytodosRef.current?.toArray().find(m => m.get('id') === id)
    if (!item) return
    const currentDone = Boolean(item.get('done'))
    const recur = item.get('recur') as Todo['recur'] | undefined
    if (!currentDone && recur) {
      // Setting done=true on a recurring item: advance due date instead
      const currentDue = item.get('dueDate') as string | null | undefined
      item.set('dueDate', nextRecurrence(currentDue ?? null, recur))
      // keep done=false
    } else {
      item.set('done', !currentDone)
    }
  }, [])

  const deleteTodo = useCallback((id: string) => {
    const arr = ytodosRef.current; if (!arr) return
    const idx = arr.toArray().findIndex(m => m.get('id') === id)
    if (idx >= 0) { arr.delete(idx, 1); setExpandedId(null) }
  }, [])

  const clearDone = useCallback(() => {
    const arr = ytodosRef.current; if (!arr) return
    ydocRef.current?.transact(() => {
      const idxs: number[] = []
      arr.toArray().forEach((m, i) => { if (m.get('done')) idxs.push(i) })
      for (let i = idxs.length - 1; i >= 0; i--) arr.delete(idxs[i], 1)
    })
  }, [])

  const setPriority = useCallback((id: string, p: Priority) => {
    ytodosRef.current?.toArray().find(m => m.get('id') === id)?.set('priority', p)
  }, [])

  const setDueDate = useCallback((id: string, date: string | null) => {
    ytodosRef.current?.toArray().find(m => m.get('id') === id)?.set('dueDate', date)
  }, [])

  const saveNote = useCallback((todoId: string, value: string) => {
    const item = ytodosRef.current?.toArray().find(m => m.get('id') === todoId)
    if (!item) return
    let yText = item.get('note') as Y.Text | undefined
    if (!yText) { yText = new Y.Text(); item.set('note', yText) }
    const current = yText.toString()
    if (value === current) return
    ydocRef.current?.transact(() => {
      yText!.delete(0, yText!.length)
      if (value) yText!.insert(0, value)
    })
  }, [])

  const addSubtask = useCallback((todoId: string, title: string) => {
    const item = ytodosRef.current?.toArray().find(m => m.get('id') === todoId)
    if (!item) return
    let arr = item.get('subtasks') as Y.Array<Y.Map<unknown>> | undefined
    if (!arr) { arr = new Y.Array(); item.set('subtasks', arr) }
    const s = new Y.Map<unknown>()
    s.set('id', crypto.randomUUID()); s.set('title', title); s.set('done', false)
    arr.push([s])
  }, [])

  const toggleSubtask = useCallback((todoId: string, subtaskId: string) => {
    const item = ytodosRef.current?.toArray().find(m => m.get('id') === todoId)
    const arr  = item?.get('subtasks') as Y.Array<Y.Map<unknown>> | undefined
    const s    = arr?.toArray().find(s => s.get('id') === subtaskId)
    if (s) s.set('done', !s.get('done'))
  }, [])

  const deleteSubtask = useCallback((todoId: string, subtaskId: string) => {
    const item = ytodosRef.current?.toArray().find(m => m.get('id') === todoId)
    const arr  = item?.get('subtasks') as Y.Array<Y.Map<unknown>> | undefined
    if (!arr) return
    const idx = arr.toArray().findIndex(s => s.get('id') === subtaskId)
    if (idx >= 0) arr.delete(idx, 1)
  }, [])

  const setRecur = useCallback((id: string, recur: Todo['recur']) => {
    ytodosRef.current?.toArray().find(m => m.get('id') === id)?.set('recur', recur)
  }, [])

  // ── Batch mutations ────────────────────────────────────────────────────────
  const exitSelectMode = useCallback(() => {
    setSelectMode(false)
    setSelectedIds(new Set())
    setListPickerOpen(false)
    setPrioPickerOpen(false)
    setSchedPickerOpen(false)
  }, [])

  const batchMarkDone = useCallback((done: boolean) => {
    const arr = ytodosRef.current; if (!arr) return
    ydocRef.current?.transact(() => {
      arr.toArray().forEach(m => {
        if (selectedIds.has(m.get('id') as string)) m.set('done', done)
      })
    })
    exitSelectMode()
  }, [selectedIds, exitSelectMode])

  const batchDelete = useCallback(() => {
    const arr = ytodosRef.current; if (!arr) return
    ydocRef.current?.transact(() => {
      const idxs: number[] = []
      arr.toArray().forEach((m, i) => { if (selectedIds.has(m.get('id') as string)) idxs.push(i) })
      for (let i = idxs.length - 1; i >= 0; i--) arr.delete(idxs[i], 1)
    })
    exitSelectMode()
  }, [selectedIds, exitSelectMode])

  const batchMove = useCallback((targetListId: string) => {
    const ydoc = ydocRef.current; if (!ydoc) return
    const sourceArr = ytodosRef.current; if (!sourceArr) return
    if (targetListId === currentListId) { exitSelectMode(); return }
    const targetArr = ydoc.getArray<Y.Map<unknown>>(`todos:${targetListId}`)
    ydoc.transact(() => {
      const toMove: Y.Map<unknown>[] = []
      const idxs: number[] = []
      sourceArr.toArray().forEach((m, i) => {
        if (selectedIds.has(m.get('id') as string)) { toMove.push(m); idxs.push(i) }
      })
      for (let i = idxs.length - 1; i >= 0; i--) sourceArr.delete(idxs[i], 1)
      const maxOrder = targetArr.toArray().reduce(
        (mx, m) => Math.max(mx, (m.get('manualOrder') as number) ?? 0), 0
      )
      toMove.forEach((m, i) => {
        const nm = new Y.Map<unknown>()
        m.forEach((v, k) => {
          if (k === 'note') {
            const newText = new Y.Text()
            const src = v as Y.Text
            if (src.length > 0) newText.insert(0, src.toString())
            nm.set(k, newText)
          } else if (v instanceof Y.Array) {
            const newArr = new Y.Array<Y.Map<unknown>>()
            ;(v as Y.Array<Y.Map<unknown>>).toArray().forEach(s => {
              const ns = new Y.Map<unknown>()
              s.forEach((sv, sk) => ns.set(sk, sv))
              newArr.push([ns])
            })
            nm.set(k, newArr)
          } else {
            nm.set(k, v)
          }
        })
        nm.set('manualOrder', maxOrder + (i + 1) * 1000)
        targetArr.push([nm])
      })
    })
    exitSelectMode()
  }, [selectedIds, currentListId, exitSelectMode])

  const batchSetPriority = useCallback((p: Priority) => {
    const arr = ytodosRef.current; if (!arr) return
    ydocRef.current?.transact(() => {
      arr.toArray().forEach(m => {
        if (selectedIds.has(m.get('id') as string)) m.set('priority', p)
      })
    })
    exitSelectMode()
  }, [selectedIds, exitSelectMode])

  const batchSchedule = useCallback((date: string) => {
    const arr = ytodosRef.current; if (!arr) return
    ydocRef.current?.transact(() => {
      arr.toArray().forEach(m => {
        if (selectedIds.has(m.get('id') as string)) m.set('dueDate', date)
      })
    })
    exitSelectMode()
  }, [selectedIds, exitSelectMode])

  const batchUnschedule = useCallback(() => {
    const arr = ytodosRef.current; if (!arr) return
    ydocRef.current?.transact(() => {
      arr.toArray().forEach(m => {
        if (selectedIds.has(m.get('id') as string)) m.set('dueDate', null)
      })
    })
    exitSelectMode()
  }, [selectedIds, exitSelectMode])

  // ── List management ───────────────────────────────────────────────────────
  function selectList(id: string) {
    setCurrentListId(id)
    localStorage.setItem('todo-current-list', id)
    setSearchQuery('')
    setFocusedIdx(null)
    setSidebarOpen(false)
  }

  const createList = useCallback((name: string) => {
    const yLists = ylistsRef.current; if (!yLists) return
    const maxOrder = yLists.toArray().reduce((mx, m) => Math.max(mx, (m.get('manualOrder') as number) ?? 0), 0)
    const id = crypto.randomUUID()
    const lm = new Y.Map<unknown>()
    lm.set('id', id); lm.set('name', name); lm.set('manualOrder', maxOrder + 1000)
    yLists.push([lm])
    selectList(id)
  }, [])

  const renameList = useCallback((id: string, name: string) => {
    ylistsRef.current?.toArray().find(m => m.get('id') === id)?.set('name', name)
  }, [])

  const deleteList = useCallback((id: string) => {
    const ydoc   = ydocRef.current
    const yLists = ylistsRef.current
    if (!ydoc || !yLists) return
    const listName = yLists.toArray().find(m => m.get('id') === id)?.get('name') as string
    const todosArr = ydoc.getArray(`todos:${id}`)
    if (todosArr.length > 0 && !window.confirm(`Delete "${listName}" and all its items?`)) return
    ydoc.transact(() => {
      if (todosArr.length > 0) todosArr.delete(0, todosArr.length)
      const idx = yLists.toArray().findIndex(m => m.get('id') === id)
      if (idx >= 0) yLists.delete(idx, 1)
    })
    const other = lists.find(l => l.id !== id)
    if (other) selectList(other.id)
  }, [lists])

  const archiveList = useCallback((id: string, archived: boolean) => {
    ylistsRef.current?.toArray().find(m => m.get('id') === id)?.set('archived', archived)
    // If archiving the current list, switch to another active one
    if (archived && id === currentListId) {
      const other = lists.find(l => l.id !== id && !l.archived)
      if (other) selectList(other.id)
    }
  }, [lists, currentListId])

  const reorderLists = useCallback((activeId: string, overId: string) => {
    const yLists = ylistsRef.current; if (!yLists) return
    const activeLists = yLists.toArray().filter(m => !m.get('archived'))
    const ai = activeLists.findIndex(m => m.get('id') === activeId)
    const oi = activeLists.findIndex(m => m.get('id') === overId)
    if (ai === -1 || oi === -1) return

    const reordered = arrayMove(activeLists, ai, oi)
    // Assign new manualOrder values based on position
    ydocRef.current?.transact(() => {
      reordered.forEach((m, idx) => {
        m.set('manualOrder', (idx + 1) * 1000)
      })
    })
  }, [])

  // ── Expand / collapse ─────────────────────────────────────────────────────
  function openRow(id: string, title: string) {
    if (expandedId && expandedId !== id) collapseRef.current()
    const todo = todos.find(t => t.id === id)
    setExpandedId(id)
    setEditValue(title)
    setNoteValue(todo?.note ?? '')
  }

  function handleRowClick(e: React.MouseEvent, id: string, title: string) {
    if ((e.target as HTMLElement).closest('.check-btn,.del-hover-btn,.drag-handle')) return
    openRow(id, title)
  }

  // ── Drag end ──────────────────────────────────────────────────────────────
  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const arr = ytodosRef.current; if (!arr) return

    const ai = sorted.findIndex(t => t.id === active.id)
    const oi = sorted.findIndex(t => t.id === over.id)
    if (ai === -1 || oi === -1) return

    const overTodo = sorted[oi]
    const newOrder = arrayMove(sorted, ai, oi)

    const prev = oi > 0                  ? newOrder[oi - 1] : null
    const next = oi < newOrder.length - 1 ? newOrder[oi + 1] : null
    const po   = prev?.manualOrder ?? (overTodo.manualOrder - 1000)
    const no   = next?.manualOrder ?? (overTodo.manualOrder + 1000)

    const yItem = arr.toArray().find(m => m.get('id') === active.id)
    if (!yItem) return
    ydocRef.current?.transact(() => {
      yItem.set('priority',    overTodo.priority)
      yItem.set('manualOrder', (po + no) / 2)
    })
  }

  // ── Sign out ──────────────────────────────────────────────────────────────
  const signOut = useCallback(async () => {
    await fetch('/auth/logout', { method: 'POST', headers: { Origin: location.origin } })
    onSignOut()
  }, [onSignOut])

  const toggleTheme = useCallback(() => {
    setTheme(t => t === 'dark' ? 'light' : 'dark')
  }, [])

  const enableNotifs = useCallback(async () => {
    const ok = await requestPermission()
    const next = ok ? 'granted' : 'denied'
    setNotifPerm(next)
    if (ok) setTimeout(triggerNotifCheck, 100)
  }, [triggerNotifCheck])

  const generateInvite = useCallback(async () => {
    setInviteLoading(true)
    setInviteUrl(null)
    try {
      const res  = await fetch('/auth/invite')
      const data = await res.json()
      if (!res.ok || !data.token) throw new Error(data.error ?? 'Failed to generate invite')
      setInviteUrl(`${location.origin}/?invite=${data.token}`)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to generate invite')
    } finally {
      setInviteLoading(false)
    }
  }, [])

  // ── Export / Import ───────────────────────────────────────────────────────
  const exportData = useCallback(() => {
    const ydoc = ydocRef.current; if (!ydoc) return
    const allLists = ydoc.getArray<Y.Map<unknown>>('lists').toArray()
    const allGroups = ydoc.getArray<Y.Map<unknown>>('groups').toArray()

    const data = {
      version: 1,
      exportedAt: new Date().toISOString(),
      groups: allGroups.map(m => ({
        id:          m.get('id'),
        name:        m.get('name'),
        manualOrder: m.get('manualOrder'),
      })),
      lists: allLists.map(m => ({
        id:          m.get('id'),
        name:        m.get('name'),
        groupId:     m.get('groupId') ?? null,
        archived:    m.get('archived') ?? false,
        manualOrder: m.get('manualOrder'),
      })),
      todos: allLists.flatMap(lm => {
        const listId = lm.get('id') as string
        return ydoc.getArray<Y.Map<unknown>>(`todos:${listId}`).toArray().map(m => ({
          listId,
          id:          m.get('id'),
          title:       m.get('title'),
          done:        m.get('done') ?? false,
          createdAt:   m.get('createdAt'),
          priority:    m.get('priority') ?? 0,
          dueDate:     m.get('dueDate') ?? null,
          manualOrder: m.get('manualOrder'),
          recur:       m.get('recur') ?? null,
          note:        (m.get('note') as Y.Text | undefined)?.toString() ?? '',
          subtasks:    ((m.get('subtasks') as Y.Array<Y.Map<unknown>> | undefined)
            ?.toArray().map(s => ({
              id:    s.get('id'),
              title: s.get('title'),
              done:  s.get('done') ?? false,
            })) ?? []),
        }))
      }),
    }

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download = `todo-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }, [])

  const importData = useCallback((file: File) => {
    const reader = new FileReader()
    reader.onload = e => {
      const ydoc = ydocRef.current; if (!ydoc) return
      let data: ReturnType<typeof JSON.parse>
      try { data = JSON.parse(e.target!.result as string) }
      catch { alert('Invalid JSON file'); return }
      if (data.version !== 1) { alert('Unsupported backup version'); return }

      ydoc.transact(() => {
        const yGroups = ydoc.getArray<Y.Map<unknown>>('groups')
        const yLists  = ydoc.getArray<Y.Map<unknown>>('lists')

        // Build lookup maps from existing data
        const existingGroupIds = new Set(yGroups.toArray().map(m => m.get('id') as string))
        const existingListIds  = new Set(yLists.toArray().map(m => m.get('id') as string))

        // Import groups — skip if ID already exists
        for (const g of (data.groups ?? [])) {
          if (existingGroupIds.has(g.id)) continue
          const gm = new Y.Map<unknown>()
          gm.set('id', g.id); gm.set('name', g.name); gm.set('manualOrder', g.manualOrder)
          yGroups.push([gm])
        }

        // Import lists — skip if ID already exists
        for (const l of (data.lists ?? [])) {
          if (existingListIds.has(l.id)) continue
          const lm = new Y.Map<unknown>()
          lm.set('id', l.id); lm.set('name', l.name)
          lm.set('groupId', l.groupId ?? null)
          lm.set('archived', l.archived ?? false)
          lm.set('manualOrder', l.manualOrder)
          yLists.push([lm])
        }

        // Import todos — skip if ID already exists in that list's array
        for (const t of (data.todos ?? [])) {
          const arr = ydoc.getArray<Y.Map<unknown>>(`todos:${t.listId}`)
          const existingIds = new Set(arr.toArray().map(m => m.get('id') as string))
          if (existingIds.has(t.id)) continue
          const nm = new Y.Map<unknown>()
          nm.set('id',          t.id)
          nm.set('title',       t.title)
          nm.set('done',        t.done ?? false)
          nm.set('createdAt',   t.createdAt)
          nm.set('priority',    t.priority ?? 0)
          nm.set('dueDate',     t.dueDate ?? null)
          nm.set('manualOrder', t.manualOrder)
          nm.set('recur',       t.recur ?? null)
          if (t.note) {
            const yt = new Y.Text(); yt.insert(0, t.note); nm.set('note', yt)
          }
          if (t.subtasks?.length) {
            const sa = new Y.Array<Y.Map<unknown>>()
            for (const s of t.subtasks) {
              const sm = new Y.Map<unknown>()
              sm.set('id', s.id); sm.set('title', s.title); sm.set('done', s.done ?? false)
              sa.push([sm])
            }
            nm.set('subtasks', sa)
          }
          arr.push([nm])
        }
      })
    }
    reader.readAsText(file)
  }, [])

  // ── Derived ───────────────────────────────────────────────────────────────
  const today    = localToday()
  const tomorrow = addDays(today, 1)
  const nextWeek = addDays(today, 7)
  const quickDates = [
    { label: 'Today',    value: today    },
    { label: 'Tomorrow', value: tomorrow },
    { label: '+7 days',  value: nextWeek },
  ]

  const visible   = todos.filter(t => filter === 'active' ? !t.done : filter === 'done' ? t.done : true)
  const remaining = todos.filter(t => !t.done).length
  const doneCount = todos.filter(t =>  t.done).length

  // Apply sort, then push done to bottom in 'all' view
  const sorted = useMemo(() => {
    const undone = filter === 'all' ? visible.filter(t => !t.done) : visible
    const done   = filter === 'all' ? visible.filter(t =>  t.done) : []

    function applySort(items: Todo[]): Todo[] {
      if (sort === 'manual') return items
      const copy = [...items]
      switch (sort) {
        case 'due':
          return copy.sort((a, b) => {
            if (!a.dueDate && !b.dueDate) return 0
            if (!a.dueDate) return 1
            if (!b.dueDate) return -1
            return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0
          })
        case 'priority':
          return copy.sort((a, b) => b.priority - a.priority || a.manualOrder - b.manualOrder)
        case 'created':
          return copy.sort((a, b) => b.createdAt - a.createdAt)
        case 'title-asc':
          return copy.sort((a, b) => a.title.localeCompare(b.title))
        case 'title-desc':
          return copy.sort((a, b) => b.title.localeCompare(a.title))
      }
    }

    return filter === 'all'
      ? [...applySort(undone), ...applySort(done)]
      : applySort(undone)
  }, [visible, sort, filter])

  // Priority group separators — only meaningful in manual or priority sort
  const groupStartIds = useMemo(() => {
    const s = new Set<string>()
    if (sort !== 'manual' && sort !== 'priority') return s
    let last: Priority | null = null
    for (const t of sorted) {
      if (t.done) break
      if (last !== null && t.priority !== last) s.add(t.id)
      last = t.priority
    }
    return s
  }, [sorted, sort])

  // Count incomplete todos per list (for sidebar badges)
  const countByList = useMemo<Record<string, number>>(() => {
    const ydoc = ydocRef.current; if (!ydoc) return {}
    const out: Record<string, number> = {}
    for (const list of lists) {
      out[list.id] = ydoc.getArray<Y.Map<unknown>>(`todos:${list.id}`)
        .toArray().filter(m => !m.get('done')).length
    }
    return out
  }, [lists, todos])

  const currentListName = lists.find(l => l.id === currentListId)?.name ?? ''

  // ── Cross-list search ──────────────────────────────────────────────────────
  const searchTrimmed = searchQuery.trim()
  const searchResults = useMemo(() => {
    if (!searchTrimmed || !ydocRef.current) return []
    const ydoc = ydocRef.current
    const q = searchTrimmed.toLowerCase()
    const results: { todo: Todo; listId: string; listName: string }[] = []
    for (const list of lists) {
      const arr = ydoc.getArray<Y.Map<unknown>>(`todos:${list.id}`)
      arr.toArray().forEach(m => {
        const title = (m.get('title') as string) ?? ''
        if (title.toLowerCase().includes(q)) {
          results.push({
            listId: list.id,
            listName: list.name,
            todo: {
              id:          m.get('id')            as string,
              title,
              done:        Boolean(m.get('done')),
              createdAt:   m.get('createdAt')     as number,
              priority:    ((m.get('priority')    as Priority) ?? 0),
              dueDate:     ((m.get('dueDate')     as string | null) ?? null),
              manualOrder: ((m.get('manualOrder') as number) ?? 0),
              subtasks:    [],
              note:        '',
              recur:       ((m.get('recur') as Todo['recur'] | undefined) ?? null),
            },
          })
        }
      })
    }
    return results
  }, [searchTrimmed, lists, todos])

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="app">
      <header className="header">
        <div className="header-left">
          {/* Hamburger — mobile only */}
          <button className="icon-btn sidebar-toggle" onClick={() => setSidebarOpen(v => !v)} aria-label="Toggle sidebar">
            <svg viewBox="0 0 18 14" width="18" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <line x1="0" y1="1" x2="18" y2="1"/><line x1="0" y1="7" x2="18" y2="7"/><line x1="0" y1="13" x2="18" y2="13"/>
            </svg>
          </button>
          <svg viewBox="0 0 24 24" width="20" height="20" className="logo">
            <rect width="24" height="24" rx="6" fill="#6366f1"/>
            <polyline points="4.5,12.5 9.5,17 19.5,7" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          <span className="app-title">{currentListName || 'Todo'}</span>
        </div>
        <div className="header-right">
          <button className="icon-btn" onClick={() => undoRef.current?.undo()} disabled={!canUndo} title="Undo (⌘Z)">
            <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 8a6 6 0 1 1 1.5 4"/><polyline points="3,4 3,8 7,8"/>
            </svg>
          </button>
          <button className="icon-btn" onClick={() => undoRef.current?.redo()} disabled={!canRedo} title="Redo (⌘⇧Z)">
            <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 8a6 6 0 1 0-1.5 4"/><polyline points="15,4 15,8 11,8"/>
            </svg>
          </button>
          <button className="icon-btn" onClick={toggleTheme} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} aria-label="Toggle theme">
            {theme === 'dark'
              ? <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                  <circle cx="9" cy="9" r="3.5"/>
                  <line x1="9" y1="1" x2="9" y2="2.5"/><line x1="9" y1="15.5" x2="9" y2="17"/>
                  <line x1="1" y1="9" x2="2.5" y2="9"/><line x1="15.5" y1="9" x2="17" y2="9"/>
                  <line x1="3.4" y1="3.4" x2="4.5" y2="4.5"/><line x1="13.5" y1="13.5" x2="14.6" y2="14.6"/>
                  <line x1="14.6" y1="3.4" x2="13.5" y2="4.5"/><line x1="4.5" y1="13.5" x2="3.4" y2="14.6"/>
                </svg>
              : <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14.5 10A6.5 6.5 0 1 1 8 3.5a5 5 0 0 0 6.5 6.5z"/>
                </svg>
            }
          </button>
          <span className={`sync-dot ${syncState}`} title={syncState}/>
          <button className="icon-btn" onClick={() => setSettingsOpen(v => !v)} aria-label="Settings">
            <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor">
              <circle cx="10" cy="10" r="2"/><circle cx="3" cy="10" r="2"/><circle cx="17" cy="10" r="2"/>
            </svg>
          </button>
        </div>
      </header>

      {settingsOpen && (
        <div className="settings-panel">
          <div className="settings-row">
            <span className="settings-label">Notifications</span>
            {notifPerm === 'granted'
              ? <span className="settings-status">On</span>
              : notifPerm === 'denied'
                ? <span className="settings-status muted">Blocked in browser</span>
                : notifPerm === 'unsupported'
                  ? <span className="settings-status muted">Not supported</span>
                  : <button className="btn-ghost small" onClick={enableNotifs}>Enable</button>
            }
          </div>
          <div className="settings-row">
            <span className="settings-label">Data</span>
            <div className="settings-actions">
              <button className="btn-ghost small" onClick={exportData}>Export</button>
              <button className="btn-ghost small" onClick={() => importRef.current?.click()}>Import</button>
            </div>
          </div>
          <input
            ref={importRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0]
              if (f) { importData(f); e.target.value = '' }
            }}
          />
          <div className="settings-row">
            <span className="settings-label">Devices</span>
            <button className="btn-ghost small" onClick={generateInvite} disabled={inviteLoading}>
              {inviteLoading ? 'Generating…' : 'Add device'}
            </button>
          </div>
          {inviteUrl && (
            <div className="invite-row">
              <input className="invite-url" readOnly value={inviteUrl} onClick={e => (e.target as HTMLInputElement).select()} />
              <button className="btn-ghost small" onClick={() => { navigator.clipboard.writeText(inviteUrl); setInviteUrl(null) }}>
                Copy &amp; close
              </button>
            </div>
          )}
          <button className="btn-ghost danger" onClick={signOut}>Sign out</button>
        </div>
      )}

      <div className="app-body">
        <Sidebar
          lists={lists}
          groups={groups}
          currentListId={currentListId}
          countByList={countByList}
          open={sidebarOpen}
          onSelect={selectList}
          onClose={() => setSidebarOpen(false)}
          onCreateList={createList}
          onRenameList={renameList}
          onDeleteList={deleteList}
          onReorderLists={reorderLists}
          onArchiveList={archiveList}
        />

        <main className="main">
          <div className="main-inner">
            {/* Add row */}
            <div className="add-row">
              <input ref={inputRef} className="add-input" value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && addTodo()}
                placeholder="What needs doing?" autoFocus
              />
              <button className="btn-primary add-btn" onClick={addTodo} disabled={!input.trim()}>Add</button>
            </div>

            {/* Search bar */}
            <div className="search-bar">
              <svg className="search-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <circle cx="6.5" cy="6.5" r="4.5"/>
                <line x1="10" y1="10" x2="14" y2="14"/>
              </svg>
              <input
                className="search-input"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search all lists…"
              />
              {searchQuery && (
                <button className="search-clear" onClick={() => setSearchQuery('')} aria-label="Clear search">
                  <svg viewBox="0 0 12 12" width="10" height="10">
                    <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                    <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                  </svg>
                </button>
              )}
            </div>

            {searchTrimmed ? (
              /* Search results */
              <ul className="search-results">
                {searchResults.length === 0 && (
                  <li className="empty">No results for "{searchTrimmed}"</li>
                )}
                {searchResults.map(({ todo, listId, listName }) => (
                  <li
                    key={`${listId}:${todo.id}`}
                    className={`search-result-item${todo.done ? ' done' : ''}`}
                    onClick={() => {
                      selectList(listId)
                      setPendingFocusId(todo.id)
                    }}
                  >
                    <span className={`check-visual${todo.done ? ' checked' : ''}`}>
                      {todo.done && (
                        <svg viewBox="0 0 12 12" width="10" height="10">
                          <polyline points="1.5,6 4.5,9 10.5,3" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      )}
                    </span>
                    <span className="todo-title">{todo.title}</span>
                    <span className="list-badge">{listName}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <>
                {/* Filters + Sort + Select toggle */}
                <div className="filters">
                  {(['all','active','done'] as Filter[]).map(f => (
                    <button key={f} className={`filter-btn${filter === f ? ' active' : ''}`} onClick={() => setFilter(f)}>{f}</button>
                  ))}
                  <select
                    className="sort-select"
                    value={sort}
                    onChange={e => {
                      const s = e.target.value as Sort
                      setSort(s)
                      if (currentListId) localStorage.setItem(`todo-sort:${currentListId}`, s)
                    }}
                  >
                    <option value="manual">Manual</option>
                    <option value="due">Due date</option>
                    <option value="priority">Priority</option>
                    <option value="created">Created</option>
                    <option value="title-asc">A → Z</option>
                    <option value="title-desc">Z → A</option>
                  </select>
                  <button
                    className={`filter-btn select-toggle${selectMode ? ' active' : ''}`}
                    onClick={() => { selectMode ? exitSelectMode() : setSelectMode(true) }}
                  >Select</button>
                </div>

                {/* List */}
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                  <SortableContext items={sorted.map(t => t.id)} strategy={verticalListSortingStrategy}>
                    <ul className="todo-list">
                      {sorted.length === 0 && (
                        <li className="empty-state">
                          <span className="empty-title">
                            {todos.length === 0
                              ? 'Nothing here yet'
                              : filter === 'done'
                                ? 'Nothing completed yet'
                                : 'All done'}
                          </span>
                          <span className="empty-sub">
                            {todos.length === 0
                              ? 'Add a task above to get started'
                              : filter !== 'done'
                                ? 'Nice work!'
                                : ''}
                          </span>
                        </li>
                      )}
                      {sorted.map((t, idx) => (
                        <SortableTodoItem
                          key={t.id}
                          todo={t}
                          isExpanded={!selectMode && expandedId === t.id}
                          isFocused={!selectMode && focusedIdx === idx}
                          editValue={editValue}
                          noteValue={noteValue}
                          expandedElRef={expandedElRef}
                          collapseRef={collapseRef}
                          onRowClick={handleRowClick}
                          onToggle={toggleTodo}
                          onDelete={deleteTodo}
                          onSetPriority={setPriority}
                          onSetDueDate={setDueDate}
                          onEditChange={setEditValue}
                          onNoteChange={setNoteValue}
                          onSaveNote={saveNote}
                          onAddSubtask={addSubtask}
                          onToggleSubtask={toggleSubtask}
                          onDeleteSubtask={deleteSubtask}
                          onSetRecur={setRecur}
                          quickDates={quickDates}
                          isGroupStart={groupStartIds.has(t.id)}
                          draggable={sort === 'manual'}
                          selectMode={selectMode}
                          isSelected={selectedIds.has(t.id)}
                          onSelect={id => setSelectedIds(prev => {
                            const next = new Set(prev)
                            if (next.has(id)) { next.delete(id) } else { next.add(id) }
                            return next
                          })}
                        />
                      ))}
                    </ul>
                  </SortableContext>
                </DndContext>

                {todos.length > 0 && (
                  <div className="footer">
                    <span className="count">{remaining} remaining</span>
                    {doneCount > 0 && <button className="btn-ghost small" onClick={clearDone}>Clear done ({doneCount})</button>}
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Batch action bar */}
      <BatchActionBar
        active={selectMode}
        count={selectedIds.size}
        total={sorted.length}
        onDone={() => batchMarkDone(true)}
        onUndone={() => batchMarkDone(false)}
        onMove={() => setListPickerOpen(true)}
        onPriority={() => setPrioPickerOpen(true)}
        onSchedule={() => setSchedPickerOpen(true)}
        onUnschedule={batchUnschedule}
        onDelete={batchDelete}
        onSelectAll={() => setSelectedIds(
          selectedIds.size === sorted.length
            ? new Set()
            : new Set(sorted.map(t => t.id))
        )}
        onExit={exitSelectMode}
      />

      {listPickerOpen && (
        <ListPicker
          lists={lists}
          groups={groups}
          currentListId={currentListId}
          onSelect={batchMove}
          onClose={() => setListPickerOpen(false)}
        />
      )}

      {prioPickerOpen && (
        <PriorityPicker
          onSelect={batchSetPriority}
          onClose={() => setPrioPickerOpen(false)}
        />
      )}

      {schedPickerOpen && (
        <SchedulePicker
          quickDates={quickDates}
          onSelect={batchSchedule}
          onClose={() => setSchedPickerOpen(false)}
        />
      )}
    </div>
  )
}
