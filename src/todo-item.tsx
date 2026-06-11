import { useState, useRef, useEffect } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { Todo, Priority } from './types.ts'
import { PRIORITY_COLOR, PRIORITY_LABEL, formatDue } from './types.ts'

function GripIcon() {
  return (
    <svg viewBox="0 0 10 14" width="10" height="14" fill="currentColor">
      <circle cx="3" cy="2.5" r="1.2"/><circle cx="7" cy="2.5" r="1.2"/>
      <circle cx="3" cy="7"   r="1.2"/><circle cx="7" cy="7"   r="1.2"/>
      <circle cx="3" cy="11.5" r="1.2"/><circle cx="7" cy="11.5" r="1.2"/>
    </svg>
  )
}

function RecurIcon() {
  return (
    <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-label="Recurring">
      <path d="M9.5 3A4 4 0 1 0 10 6.5"/>
      <polyline points="8,1 9.5,3 11.5,2"/>
    </svg>
  )
}

export interface SortableItemProps {
  todo:            Todo
  isExpanded:      boolean
  isFocused:       boolean
  editValue:       string
  noteValue:       string
  expandedElRef:   { current: HTMLLIElement | null }
  collapseRef:     { current: () => void }
  onRowClick:      (e: React.MouseEvent, id: string, title: string) => void
  onToggle:        (id: string) => void
  onDelete:        (id: string) => void
  onSetPriority:   (id: string, p: Priority) => void
  onSetDueDate:    (id: string, date: string | null) => void
  onEditChange:    (v: string) => void
  onNoteChange:    (v: string) => void
  onSaveNote:      (todoId: string, v: string) => void
  onAddSubtask:    (todoId: string, title: string) => void
  onToggleSubtask: (todoId: string, subtaskId: string) => void
  onDeleteSubtask: (todoId: string, subtaskId: string) => void
  onSetRecur:      (id: string, recur: Todo['recur']) => void
  quickDates:      { label: string; value: string }[]
  isGroupStart:    boolean
  selectMode?:     boolean
  isSelected?:     boolean
  onSelect?:       (id: string) => void
  draggable?:      boolean
}

export function SortableTodoItem({
  todo: t,
  isExpanded, isFocused, editValue, noteValue,
  expandedElRef, collapseRef,
  onRowClick, onToggle, onDelete,
  onSetPriority, onSetDueDate,
  onEditChange, onNoteChange, onSaveNote,
  onAddSubtask, onToggleSubtask, onDeleteSubtask,
  onSetRecur,
  quickDates, isGroupStart,
  selectMode = false, isSelected = false, onSelect,
  draggable = true,
}: SortableItemProps) {
  const [subtaskInput, setSubtaskInput] = useState('')
  const noteRef = useRef<HTMLTextAreaElement>(null)

  const {
    attributes, listeners,
    setNodeRef, setActivatorNodeRef,
    transform, transition, isDragging,
  } = useSortable({ id: t.id, disabled: isExpanded || selectMode || !draggable })

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : undefined,
    zIndex:  isDragging ? 10  : undefined,
  }

  // Resize textarea when expanding
  useEffect(() => {
    if (isExpanded && noteRef.current) autoResize(noteRef.current)
  }, [isExpanded])

  const refCb = (node: HTMLLIElement | null) => {
    setNodeRef(node)
    if (isExpanded) expandedElRef.current = node
  }

  const due      = t.dueDate ? formatDue(t.dueDate) : null
  const isOverdue = due?.cls === 'overdue' && !t.done

  function autoResize(el: HTMLTextAreaElement) {
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }

  function submitSubtask() {
    const title = subtaskInput.trim()
    if (title) { onAddSubtask(t.id, title); setSubtaskInput('') }
  }

  const RECUR_OPTIONS: { label: string; value: Todo['recur'] }[] = [
    { label: 'None',    value: null      },
    { label: 'Daily',   value: 'daily'   },
    { label: 'Weekly',  value: 'weekly'  },
    { label: 'Monthly', value: 'monthly' },
  ]

  if (isExpanded) {
    const doneSubs = t.subtasks.filter(s => s.done).length
    return (
      <li ref={refCb} style={style}
        className={`todo-item expanded${t.done ? ' done' : ''}${isGroupStart ? ' group-start' : ''}`}
        {...attributes}
      >
        <div className="expanded-top">
          <button className={`check-btn${t.done ? ' checked' : ''}`} onClick={() => onToggle(t.id)}>
            {t.done && <svg viewBox="0 0 12 12" width="12" height="12"><polyline points="1.5,6 4.5,9 10.5,3" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
          </button>
          <input
            className="edit-input" value={editValue} autoFocus
            onChange={e => onEditChange(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); collapseRef.current() }
            }}
          />
        </div>

        <div className="expanded-fields">
          {/* Priority */}
          <div className="field-row">
            <span className="field-label">Priority</span>
            <div className="opts-row">
              {([1,2,3] as Priority[]).map(p => (
                <button key={p}
                  className={`opt-btn${t.priority === p ? ' opt-active' : ''}`}
                  style={t.priority === p ? { color: PRIORITY_COLOR[p], borderColor: PRIORITY_COLOR[p], background: PRIORITY_COLOR[p]+'22' } : {}}
                  onClick={() => onSetPriority(t.id, t.priority === p ? 0 : p)}
                >{PRIORITY_LABEL[p]}</button>
              ))}
            </div>
          </div>

          {/* Due date */}
          <div className="field-row">
            <span className="field-label">Due</span>
            <div className="opts-row">
              {quickDates.map(({ label, value }) => (
                <button key={label}
                  className={`opt-btn${t.dueDate === value ? ' opt-active' : ''}`}
                  onClick={() => onSetDueDate(t.id, t.dueDate === value ? null : value)}
                >{label}</button>
              ))}
              <input type="date" className="custom-date" value={t.dueDate ?? ''} title="Custom date"
                onChange={e => onSetDueDate(t.id, e.target.value || null)}
              />
            </div>
          </div>

          {/* Repeat */}
          <div className="field-row">
            <span className="field-label">Repeat</span>
            <div className="opts-row">
              {RECUR_OPTIONS.map(({ label, value }) => {
                const isSelected = t.recur === value
                return (
                  <button key={label}
                    className={`opt-btn${isSelected ? ' opt-active' : ''}`}
                    onClick={() => onSetRecur(t.id, isSelected && value !== null ? null : value)}
                  >{label}</button>
                )
              })}
            </div>
          </div>

          {/* Subtasks */}
          <div className="field-row field-row-top field-row-subtasks">
            <span className="field-label">
              Tasks
              {t.subtasks.length > 0 && <span className="subtask-fraction">{doneSubs}/{t.subtasks.length}</span>}
            </span>
            <div className="subtask-list">
              {t.subtasks.map(s => (
                <div key={s.id} className={`subtask-item${s.done ? ' done' : ''}`}>
                  <button className={`check-btn check-btn-sm${s.done ? ' checked' : ''}`}
                    onClick={() => onToggleSubtask(t.id, s.id)}
                  >
                    {s.done && <svg viewBox="0 0 10 10" width="10" height="10"><polyline points="1,5 3.5,7.5 9,2" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                  </button>
                  <span className="subtask-title">{s.title}</span>
                  <button className="subtask-del" onClick={() => onDeleteSubtask(t.id, s.id)} aria-label="Remove subtask">
                    <svg viewBox="0 0 12 12" width="10" height="10">
                      <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                      <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                    </svg>
                  </button>
                </div>
              ))}
              <input className="subtask-add" value={subtaskInput} placeholder="Add task…"
                onChange={e => setSubtaskInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter')  { e.preventDefault(); submitSubtask() }
                  if (e.key === 'Escape') setSubtaskInput('')
                }}
              />
            </div>
          </div>

          {/* Note */}
          <div className="field-row field-row-top">
            <span className="field-label">Note</span>
            <textarea ref={noteRef} className="note-textarea" value={noteValue} placeholder="Add a note…" rows={1}
              onChange={e => { onNoteChange(e.target.value); autoResize(e.target) }}
              onFocus={e => autoResize(e.target)}
              onBlur={() => onSaveNote(t.id, noteValue)}
            />
          </div>

          <button className="delete-btn" onClick={() => onDelete(t.id)}>Delete</button>
        </div>
      </li>
    )
  }

  // ── Collapsed ────────────────────────────────────────────────────────────
  const totalSubs = t.subtasks.length
  const doneSubs2 = t.subtasks.filter(s => s.done).length

  if (selectMode) {
    return (
      <li ref={refCb} style={style}
        className={`todo-item${t.done ? ' done' : ''}${isGroupStart ? ' group-start' : ''} select-mode-item${isSelected ? ' selected' : ''}`}
        onClick={() => onSelect?.(t.id)}
        {...attributes}
      >
        <span className={`select-circle${isSelected ? ' checked' : ''}`}>
          {isSelected && (
            <svg viewBox="0 0 12 12" width="10" height="10">
              <polyline points="1.5,6 4.5,9 10.5,3" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          )}
        </span>

        <span className="todo-title">{t.title}</span>

        <div className="todo-meta">
          {t.recur && <span className="recur-indicator" title={`Repeats ${t.recur}`}><RecurIcon /></span>}
          {totalSubs > 0 && <span className="subtask-chip">{doneSubs2}/{totalSubs}</span>}
          {due && !t.done && <span className={`due-chip ${due.cls}`}>{due.text}</span>}
          {t.priority > 0 && <span className="priority-pip" style={{ background: PRIORITY_COLOR[t.priority] }} title={PRIORITY_LABEL[t.priority]}/>}
        </div>
      </li>
    )
  }

  return (
    <li ref={refCb} style={style}
      className={`todo-item${t.done ? ' done' : ''}${isOverdue ? ' overdue-item' : ''}${isGroupStart ? ' group-start' : ''}${isFocused ? ' kb-focused' : ''}`}
      onClick={e => onRowClick(e, t.id, t.title)}
      {...attributes}
    >
      {draggable && (
        <button ref={setActivatorNodeRef} className="drag-handle" {...listeners}
          onClick={e => e.stopPropagation()} aria-label="Drag to reorder"
        ><GripIcon /></button>
      )}

      <button className={`check-btn${t.done ? ' checked' : ''}`}
        onClick={e => { e.stopPropagation(); onToggle(t.id) }}
      >
        {t.done && <svg viewBox="0 0 12 12" width="12" height="12"><polyline points="1.5,6 4.5,9 10.5,3" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
      </button>

      <span className="todo-title">{t.title}</span>

      <div className="todo-meta">
        {t.recur && <span className="recur-indicator" title={`Repeats ${t.recur}`}><RecurIcon /></span>}
        {totalSubs > 0 && <span className="subtask-chip">{doneSubs2}/{totalSubs}</span>}
        {due && !t.done && <span className={`due-chip ${due.cls}`}>{due.text}</span>}
        {t.priority > 0 && <span className="priority-pip" style={{ background: PRIORITY_COLOR[t.priority] }} title={PRIORITY_LABEL[t.priority]}/>}
      </div>

      <button className="del-hover-btn" onClick={e => { e.stopPropagation(); onDelete(t.id) }} aria-label="Delete">
        <svg viewBox="0 0 12 12" width="12" height="12">
          <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        </svg>
      </button>
    </li>
  )
}
