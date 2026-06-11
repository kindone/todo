import { useState, useRef, useEffect } from 'react'
import {
  DndContext, closestCenter,
  PointerSensor, KeyboardSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, sortableKeyboardCoordinates,
  verticalListSortingStrategy, useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { TodoList, ListGroup } from './types.ts'

function SidebarGripIcon() {
  return (
    <svg viewBox="0 0 10 14" width="8" height="12" fill="currentColor">
      <circle cx="3" cy="2.5" r="1.1"/><circle cx="7" cy="2.5" r="1.1"/>
      <circle cx="3" cy="7"   r="1.1"/><circle cx="7" cy="7"   r="1.1"/>
      <circle cx="3" cy="11.5" r="1.1"/><circle cx="7" cy="11.5" r="1.1"/>
    </svg>
  )
}

function ArchiveIcon() {
  return (
    <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="1" width="10" height="3" rx="1"/>
      <path d="M2 4v6a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4"/>
      <line x1="4.5" y1="6.5" x2="7.5" y2="6.5"/>
    </svg>
  )
}

function UnarchiveIcon() {
  return (
    <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="1" width="10" height="3" rx="1"/>
      <path d="M2 4v6a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4"/>
      <polyline points="4.5,8 6,6 7.5,8"/>
      <line x1="6" y1="6" x2="6" y2="9.5"/>
    </svg>
  )
}

interface SortableListItemProps {
  list:          TodoList
  isActive:      boolean
  count:         number
  editingId:     string | null
  editingName:   string
  editRef:       React.RefObject<HTMLInputElement | null>
  nonArchivedCount: number
  onSelect:      (id: string) => void
  onClose:       () => void
  onDoubleClick: (id: string, name: string) => void
  onEditChange:  (v: string) => void
  onCommitRename: () => void
  onCancelEdit:  () => void
  onDelete:      (id: string) => void
  onArchive:     (id: string, archived: boolean) => void
}

function SortableListItem({
  list, isActive, count,
  editingId, editingName, editRef,
  nonArchivedCount,
  onSelect, onClose, onDoubleClick,
  onEditChange, onCommitRename, onCancelEdit,
  onDelete, onArchive,
}: SortableListItemProps) {
  const {
    attributes, listeners,
    setNodeRef, setActivatorNodeRef,
    transform, transition, isDragging,
  } = useSortable({ id: list.id })

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : undefined,
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`list-item${isActive ? ' active' : ''}`}
      {...attributes}
    >
      {/* Grip handle */}
      <button
        ref={setActivatorNodeRef}
        className="sidebar-grip"
        {...listeners}
        onClick={e => e.stopPropagation()}
        aria-label="Drag to reorder"
      >
        <SidebarGripIcon />
      </button>

      {editingId === list.id ? (
        <input
          ref={editRef}
          className="list-name-input"
          value={editingName}
          onChange={e => onEditChange(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter')  { e.preventDefault(); onCommitRename() }
            if (e.key === 'Escape') onCancelEdit()
          }}
          onBlur={onCommitRename}
        />
      ) : (
        <>
          <button
            className="list-select-btn"
            onClick={() => { onSelect(list.id); onClose() }}
            onDoubleClick={() => onDoubleClick(list.id, list.name)}
          >
            <span className="list-name">{list.name}</span>
          </button>

          {/* Count — outside select button so it stays put regardless of action buttons */}
          <span className="list-count">{count > 0 ? count : ''}</span>

          {/* Archive button — always in layout (opacity hides it), reveals on hover */}
          <button
            className="list-archive-btn"
            onClick={e => { e.stopPropagation(); onArchive(list.id, true) }}
            aria-label="Archive list"
            title="Archive"
          >
            <ArchiveIcon />
          </button>

          {/* Delete button — always in layout for consistent alignment; hidden when not applicable */}
          <button
            className="list-del-btn"
            style={{ visibility: (isActive && nonArchivedCount > 1) ? undefined : 'hidden' }}
            onClick={() => onDelete(list.id)}
            aria-label="Delete list"
          >
            <svg viewBox="0 0 12 12" width="10" height="10">
              <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
          </button>
        </>
      )}
    </li>
  )
}

function GroupListItem({
  list, isActive, count,
  editingId, editingName, editRef,
  nonArchivedCount,
  onSelect, onClose, onDoubleClick,
  onEditChange, onCommitRename, onCancelEdit,
  onDelete, onArchive,
}: SortableListItemProps) {
  return (
    <li className={`list-item${isActive ? ' active' : ''}`}>
      {editingId === list.id ? (
        <input
          ref={editRef}
          className="list-name-input"
          value={editingName}
          onChange={e => onEditChange(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter')  { e.preventDefault(); onCommitRename() }
            if (e.key === 'Escape') onCancelEdit()
          }}
          onBlur={onCommitRename}
        />
      ) : (
        <>
          <button className="list-select-btn" onClick={() => { onSelect(list.id); onClose() }} onDoubleClick={() => onDoubleClick(list.id, list.name)}>
            <span className="list-name">{list.name}</span>
          </button>
          <span className="list-count">{count > 0 ? count : ''}</span>
          <button className="list-archive-btn" onClick={e => { e.stopPropagation(); onArchive(list.id, true) }} aria-label="Archive list" title="Archive"><ArchiveIcon /></button>
          <button className="list-del-btn" style={{ visibility: (isActive && nonArchivedCount > 1) ? undefined : 'hidden' }} onClick={() => onDelete(list.id)} aria-label="Delete list">
            <svg viewBox="0 0 12 12" width="10" height="10"><line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
          </button>
        </>
      )}
    </li>
  )
}

interface SidebarProps {
  lists:           TodoList[]
  groups:          ListGroup[]
  currentListId:   string | null
  countByList:     Record<string, number>
  open:            boolean
  onSelect:        (id: string) => void
  onClose:         () => void
  onCreateList:    (name: string) => void
  onRenameList:    (id: string, name: string) => void
  onDeleteList:    (id: string) => void
  onReorderLists:  (activeId: string, overId: string) => void
  onArchiveList:   (id: string, archived: boolean) => void
}

export function Sidebar({
  lists, groups, currentListId, countByList, open,
  onSelect, onClose, onCreateList, onRenameList, onDeleteList,
  onReorderLists, onArchiveList,
}: SidebarProps) {
  const [adding,         setAdding]         = useState(false)
  const [newName,        setNewName]         = useState('')
  const [editingId,      setEditingId]       = useState<string | null>(null)
  const [editingName,    setEditingName]     = useState('')
  const [archivedOpen,   setArchivedOpen]   = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const newRef  = useRef<HTMLInputElement>(null)
  const editRef = useRef<HTMLInputElement | null>(null)

  function toggleGroup(id: string) {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(id)) { next.delete(id) } else { next.add(id) }
      return next
    })
  }

  useEffect(() => { if (adding)    newRef.current?.focus()  }, [adding])
  useEffect(() => { if (editingId) editRef.current?.focus() }, [editingId])

  function commitCreate() {
    const n = newName.trim()
    if (n) onCreateList(n)
    setAdding(false); setNewName('')
  }

  function commitRename() {
    const n = editingName.trim()
    if (n && editingId) onRenameList(editingId, n)
    setEditingId(null)
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (over && active.id !== over.id) {
      onReorderLists(String(active.id), String(over.id))
    }
  }

  const activeLists            = lists.filter(l => !l.archived)
  const ungroupedActiveLists   = activeLists.filter(l => !l.groupId)
  const archivedLists          = lists.filter(l =>  l.archived)
  const nonArchivedCount       = activeLists.length

  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose}/>}
      <nav className={`sidebar${open ? ' open' : ''}`}>
        <div className="sidebar-header">Lists</div>

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={ungroupedActiveLists.map(l => l.id)} strategy={verticalListSortingStrategy}>
            <ul className="list-nav">
              {ungroupedActiveLists.map(list => {
                const count    = countByList[list.id] ?? 0
                const isActive = list.id === currentListId
                return (
                  <SortableListItem
                    key={list.id}
                    list={list}
                    isActive={isActive}
                    count={count}
                    editingId={editingId}
                    editingName={editingName}
                    editRef={editRef}
                    nonArchivedCount={nonArchivedCount}
                    onSelect={onSelect}
                    onClose={onClose}
                    onDoubleClick={(id, name) => { setEditingId(id); setEditingName(name) }}
                    onEditChange={setEditingName}
                    onCommitRename={commitRename}
                    onCancelEdit={() => setEditingId(null)}
                    onDelete={onDeleteList}
                    onArchive={onArchiveList}
                  />
                )
              })}
            </ul>
          </SortableContext>
        </DndContext>

        {/* Groups */}
        {groups.map(group => {
          const groupLists = activeLists.filter(l => l.groupId === group.id)
          if (groupLists.length === 0) return null
          const collapsed = collapsedGroups.has(group.id)
          return (
            <div key={group.id} className="list-group">
              <button className="list-group-header" onClick={() => toggleGroup(group.id)}>
                <svg viewBox="0 0 8 8" width="8" height="8" fill="currentColor"
                  style={{ transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)', transition: 'transform 0.15s', flexShrink: 0 }}>
                  <polygon points="1,1 7,4 1,7"/>
                </svg>
                <span>{group.name}</span>
              </button>
              {!collapsed && (
                <ul className="list-nav list-group-items">
                  {groupLists.map(list => (
                    <GroupListItem
                      key={list.id}
                      list={list}
                      isActive={list.id === currentListId}
                      count={countByList[list.id] ?? 0}
                      editingId={editingId}
                      editingName={editingName}
                      editRef={editRef}
                      nonArchivedCount={nonArchivedCount}
                      onSelect={onSelect}
                      onClose={onClose}
                      onDoubleClick={(id, name) => { setEditingId(id); setEditingName(name) }}
                      onEditChange={setEditingName}
                      onCommitRename={commitRename}
                      onCancelEdit={() => setEditingId(null)}
                      onDelete={onDeleteList}
                      onArchive={onArchiveList}
                    />
                  ))}
                </ul>
              )}
            </div>
          )
        })}

        {adding ? (
          <div className="sidebar-new-row">
            <input
              ref={newRef}
              className="list-name-input"
              value={newName}
              placeholder="List name"
              onChange={e => setNewName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter')  { e.preventDefault(); commitCreate() }
                if (e.key === 'Escape') { setAdding(false); setNewName('') }
              }}
              onBlur={commitCreate}
            />
          </div>
        ) : (
          <button className="new-list-btn" onClick={() => setAdding(true)}>
            <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="6" y1="1" x2="6" y2="11"/><line x1="1" y1="6" x2="11" y2="6"/>
            </svg>
            New list
          </button>
        )}

        {/* Archived section */}
        {archivedLists.length > 0 && (
          <div className="archived-section">
            <button
              className="archived-header"
              onClick={() => setArchivedOpen(v => !v)}
            >
              <svg
                viewBox="0 0 10 10" width="8" height="8" fill="currentColor"
                style={{ transform: archivedOpen ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform 0.15s' }}
              >
                <polygon points="2,1 8,5 2,9"/>
              </svg>
              Archived ({archivedLists.length})
            </button>

            {archivedOpen && (
              <ul className="list-nav archived-list">
                {archivedLists.map(list => {
                  const count    = countByList[list.id] ?? 0
                  const isActive = list.id === currentListId
                  return (
                    <li key={list.id} className={`list-item${isActive ? ' active' : ''}`}>
                      <button
                        className="list-select-btn"
                        onClick={() => { onSelect(list.id); onClose() }}
                      >
                        <span className="list-name">{list.name}</span>
                        {count > 0 && <span className="list-count">{count}</span>}
                      </button>
                      <button
                        className="list-archive-btn"
                        onClick={e => { e.stopPropagation(); onArchiveList(list.id, false) }}
                        aria-label="Unarchive list"
                        title="Unarchive"
                      >
                        <UnarchiveIcon />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
      </nav>
    </>
  )
}
