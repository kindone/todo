import { useState } from 'react'
import type { TodoList, ListGroup, Priority } from './types.ts'
import { PRIORITY_COLOR, PRIORITY_LABEL } from './types.ts'

// ── Schedule Picker ───────────────────────────────────────────────────────────

interface SchedulePickerProps {
  quickDates: { label: string; value: string }[]
  onSelect:   (date: string) => void
  onClose:    () => void
}

export function SchedulePicker({ quickDates, onSelect, onClose }: SchedulePickerProps) {
  return (
    <div className="picker-backdrop" onClick={onClose}>
      <div className="schedule-batch-picker" onClick={e => e.stopPropagation()}>
        <div className="picker-header">Set due date</div>
        <div className="schedule-batch-options">
          {quickDates.map(({ label, value }) => (
            <button key={label} className="priority-batch-btn" onClick={() => onSelect(value)}>
              <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <rect x="1" y="2" width="12" height="11" rx="2"/>
                <line x1="1" y1="6" x2="13" y2="6"/>
                <line x1="4" y1="1" x2="4" y2="3"/>
                <line x1="10" y1="1" x2="10" y2="3"/>
              </svg>
              {label}
            </button>
          ))}
          <div className="sched-custom-row">
            <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <rect x="1" y="2" width="12" height="11" rx="2"/>
              <line x1="1" y1="6" x2="13" y2="6"/>
              <line x1="4" y1="1" x2="4" y2="3"/>
              <line x1="10" y1="1" x2="10" y2="3"/>
            </svg>
            <input
              type="date"
              className="sched-date-input"
              onChange={e => { if (e.target.value) onSelect(e.target.value) }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

// ── List Picker ───────────────────────────────────────────────────────────────

interface ListPickerProps {
  lists:         TodoList[]
  groups:        ListGroup[]
  currentListId: string | null
  onSelect:      (listId: string) => void
  onClose:       () => void
}

export function ListPicker({ lists, groups, currentListId, onSelect, onClose }: ListPickerProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())

  function toggleGroup(id: string) {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(id)) { next.delete(id) } else { next.add(id) }
      return next
    })
  }

  const activeLists    = lists.filter(l => !l.archived)
  const ungroupedLists = activeLists.filter(l => !l.groupId)

  return (
    <div className="picker-backdrop" onClick={onClose}>
      <div className="list-picker" onClick={e => e.stopPropagation()}>
        <div className="picker-header">Move to list</div>
        <div className="picker-body">
          {ungroupedLists.map(list => (
            <button
              key={list.id}
              className={`picker-item${list.id === currentListId ? ' current' : ''}`}
              onClick={() => list.id !== currentListId && onSelect(list.id)}
              disabled={list.id === currentListId}
            >
              {list.name}
              {list.id === currentListId && <span className="picker-current-tag">current</span>}
            </button>
          ))}

          {groups.map(group => {
            const groupLists = activeLists.filter(l => l.groupId === group.id)
            if (groupLists.length === 0) return null
            const collapsed = collapsedGroups.has(group.id)
            return (
              <div key={group.id}>
                <button className="picker-group-header" onClick={() => toggleGroup(group.id)}>
                  <svg viewBox="0 0 8 8" width="8" height="8" fill="currentColor"
                    style={{ transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)', transition: 'transform 0.15s', flexShrink: 0 }}>
                    <polygon points="1,1 7,4 1,7"/>
                  </svg>
                  <span>{group.name}</span>
                </button>
                {!collapsed && groupLists.map(list => (
                  <button
                    key={list.id}
                    className={`picker-item indented${list.id === currentListId ? ' current' : ''}`}
                    onClick={() => list.id !== currentListId && onSelect(list.id)}
                    disabled={list.id === currentListId}
                  >
                    {list.name}
                    {list.id === currentListId && <span className="picker-current-tag">current</span>}
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ── Priority Picker ───────────────────────────────────────────────────────────

interface PriorityPickerProps {
  onSelect: (p: Priority) => void
  onClose:  () => void
}

export function PriorityPicker({ onSelect, onClose }: PriorityPickerProps) {
  return (
    <div className="picker-backdrop" onClick={onClose}>
      <div className="priority-batch-picker" onClick={e => e.stopPropagation()}>
        <div className="picker-header">Set priority</div>
        <div className="priority-batch-options">
          {([3, 2, 1, 0] as Priority[]).map(p => (
            <button key={p} className="priority-batch-btn" onClick={() => onSelect(p)}>
              <span
                className="priority-batch-pip"
                style={{ background: p === 0 ? 'var(--text-muted)' : PRIORITY_COLOR[p] }}
              />
              {p === 0 ? 'None' : PRIORITY_LABEL[p]}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Batch Action Bar ──────────────────────────────────────────────────────────

interface BatchActionBarProps {
  active:       boolean
  count:        number
  total:        number
  onDone:       () => void
  onUndone:     () => void
  onMove:       () => void
  onPriority:   () => void
  onSchedule:   () => void
  onUnschedule: () => void
  onDelete:     () => void
  onSelectAll:  () => void
  onExit:       () => void
}

export function BatchActionBar({
  active, count, total,
  onDone, onUndone, onMove, onPriority, onSchedule, onUnschedule, onDelete,
  onSelectAll, onExit,
}: BatchActionBarProps) {
  return (
    <div className={`batch-bar${active ? ' visible' : ''}`}>
      <div className="batch-actions">
        <button className="batch-btn" onClick={onDone} disabled={count === 0}>
          <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="2,7 5.5,10.5 12,3"/>
          </svg>
          Done
        </button>
        <button className="batch-btn" onClick={onUndone} disabled={count === 0}>
          <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="7" cy="7" r="5"/>
          </svg>
          Undone
        </button>
        <button className="batch-btn" onClick={onMove} disabled={count === 0}>
          <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 7h10M8 3l4 4-4 4"/>
          </svg>
          Move
        </button>
        <button className="batch-btn" onClick={onPriority} disabled={count === 0}>
          <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="7" cy="7" r="3" fill="currentColor"/>
          </svg>
          Priority
        </button>
        <button className="batch-btn" onClick={onSchedule} disabled={count === 0}>
          <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="1" y="2" width="12" height="11" rx="2"/>
            <line x1="1" y1="6" x2="13" y2="6"/>
            <line x1="4" y1="1" x2="4" y2="3"/>
            <line x1="10" y1="1" x2="10" y2="3"/>
          </svg>
          Schedule
        </button>
        <button className="batch-btn" onClick={onUnschedule} disabled={count === 0}>
          <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="1" y="2" width="12" height="11" rx="2"/>
            <line x1="1" y1="6" x2="13" y2="6"/>
            <line x1="4" y1="1" x2="4" y2="3"/>
            <line x1="10" y1="1" x2="10" y2="3"/>
            <line x1="5" y1="9" x2="9" y2="9" strokeWidth="2"/>
          </svg>
          Unschedule
        </button>
        <button className="batch-btn danger" onClick={onDelete} disabled={count === 0}>
          <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <line x1="2.5" y1="4" x2="11.5" y2="4"/>
            <path d="M5 4V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1"/>
            <path d="M4 4l.6 8h4.8l.6-8"/>
          </svg>
          Delete
        </button>
      </div>
      <div className="batch-meta">
        <span className="batch-count">{count > 0 ? count : ''}</span>
        <button className="batch-select-all" onClick={onSelectAll}>
          {count > 0 && count === total ? 'Deselect all' : 'Select all'}
        </button>
        <button className="batch-exit" onClick={onExit} aria-label="Exit selection">
          <svg viewBox="0 0 12 12" width="11" height="11">
            <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
        </button>
      </div>
    </div>
  )
}
