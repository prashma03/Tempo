import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Activity, ArrowRight, Bell, CalendarDays, ChevronDown, ChevronRight, CircleCheck, ClipboardList, FlaskConical, GripVertical, Keyboard, LayoutGrid, LockKeyhole, MessageSquare, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, SlidersHorizontal, Tags, Trash2, Users, X } from 'lucide-react'
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, rectIntersection, useDroppable, useSensor, useSensors } from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { MotionConfig, motion } from 'motion/react'
import { client, guestSession, liveData } from './data'
import type { WorkspaceData } from './data'
import { dueLabel, emptyBoard, emptyFilters, errorText, filterTasks, priorities, pulse, statusName, statuses } from './domain'
import type { Board, Mutate, Status, Task } from './domain'
import { Modal, ToggleList } from './Controls'
import { TaskEditor } from './TaskEditor'
import { demoData, demoUser, resetDemo } from './demo'
import { historyWindow } from './momentum'
import { PulseView } from './PulseView'
import type { History } from './PulseView'
import { BoardSkeleton, CommandPalette, EmptyArt, Mark, Popup, Toast, Walkthrough, WorkspaceWelcome } from './WorkspaceUI'
import type { Command, ToastMessage } from './WorkspaceUI'
import './upgrade.css'

const views = [
  { name: 'Board', icon: LayoutGrid },
  { name: 'Pulse', icon: Activity },
  { name: 'Team', icon: Users },
  { name: 'Labels', icon: Tags },
] as const
type View = typeof views[number]['name']
type Editor = { id: string | null; status: Status; deleting?: boolean }
type Intelligence = ReturnType<typeof pulse>
const taskOrder = (a: Task, b: Task) => a.position - b.position || a.id.localeCompare(b.id)
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
const commandHint = typeof navigator !== 'undefined' && /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'

function Card({ task, board, blocked, open, handle }: {
  task: Task; board: Board; blocked: boolean; open?: () => void; handle?: ReactNode
}) {
  const members = board.members.filter(member => board.assignments.some(link => link.task_id === task.id && link.member_id === member.id))
  const labels = board.labels.filter(label => board.tags.some(link => link.task_id === task.id && link.label_id === label.id))
  const due = dueLabel(task)
  const count = board.counts[task.id]
  return <article className="card">
    <div className="card-head">
      {open ? <button className="card-title" onClick={open}>{task.title}</button> : <span className="card-title">{task.title}</span>}
      {handle}
    </div>
    {task.description && <p className="card-description">{task.description}</p>}
    <div className="badges">
      <span className={`badge priority-${task.priority}`}><Activity size={12} />{task.priority}</span>
      {blocked && <span className="badge warning"><LockKeyhole size={12} /> Blocked</span>}
      {due && <span className={`badge ${due === 'Overdue' ? 'warning' : ''}`} title={task.due_date ?? undefined}><CalendarDays size={13} /> {due}</span>}
      {labels.map(label => <span className="badge" key={label.id}><i style={{ background: label.color }} />{label.name}</span>)}
    </div>
    {(members.length > 0 || count > 0) && <div className="card-foot">
      <div className="avatars avatar-stack">{members.slice(0, 3).map(member => <span key={member.id} title={member.name} aria-label={member.name} style={{ borderColor: member.color }}>{initials(member.name)}</span>)}
        {members.length > 3 && <span title={members.slice(3).map(member => member.name).join(', ')}>+{members.length - 3}</span>}</div>
      {count > 0 && <span className="comment-count" aria-label={`${count} comments`}><MessageSquare size={14} /> {count}</span>}
    </div>}
  </article>
}

function SortableCard({ task, board, blocked, open, move, remove, disabled }: {
  task: Task; board: Board; blocked: boolean; open: () => void; move: (status: Status) => void; remove: () => void; disabled: boolean
}) {
  const item = useSortable({ id: task.id, data: { status: task.status }, disabled })
  const triggerId = useId()
  const t = item.transform
  return <div ref={item.setNodeRef} className={item.isOver && !item.isDragging ? 'drop-card' : undefined}
    onContextMenu={event => {
      if (disabled) return
      event.preventDefault()
      document.getElementById(triggerId)?.click()
    }}
    style={{ transform: t ? `translate3d(${t.x}px,${t.y}px,0)` : undefined, transition: item.transition, opacity: item.isDragging ? 0.3 : 1 }}>
    <Card task={task} board={board} blocked={blocked} open={open} handle={
      <span className="card-actions"><Popup label={`Actions for ${task.title}`} triggerId={triggerId} disabled={disabled} content={close => <>
        <button onClick={() => { close(); open() }}><ClipboardList size={15} /> Open task</button>
        <p>Move to</p>
        {statuses.filter(status => status !== task.status).map(status => <button key={status} onClick={() => { close(); move(status) }}><ArrowRight size={15} /> {statusName[status]}</button>)}
        <button className="danger" onClick={() => { close(); remove() }}><Trash2 size={15} /> Delete task</button>
      </>}><MoreHorizontal size={16} /></Popup>
      <button ref={item.setActivatorNodeRef} className="icon-button grip" {...item.attributes} {...item.listeners}
        disabled={disabled} title="Drag to move" aria-label={`Drag ${task.title}`}><GripVertical size={17} /></button></span>
    } />
  </div>
}

function Column({ status, tasks, board, insights, open, create, move, remove, busy }: {
  status: Status; tasks: Task[]; board: Board; insights: Intelligence; open: (task: Task) => void; create: () => void
  move: (task: Task, status: Status) => void; remove: (task: Task) => void; busy: boolean
}) {
  const column = useDroppable({ id: status, data: { status } })
  return <section ref={column.setNodeRef} className={`column ${column.isOver ? 'drop-column' : ''}`} aria-label={statusName[status]}>
    <h2 className="column-head"><span className={`status-dot ${status}`} />{statusName[status]} <span className="count">{tasks.length}</span>
      <button className="icon-button column-plus" title={`Add task to ${statusName[status]}`} aria-label={`Add task to ${statusName[status]}`} disabled={busy} onClick={create}><Plus size={17} /></button>
    </h2>
    <SortableContext items={tasks.map(task => task.id)} strategy={verticalListSortingStrategy}>
      <div className="column-items">
        {tasks.map(task => <SortableCard key={task.id} task={task} board={board} blocked={insights.blocked.has(task.id)} open={() => open(task)}
          move={destination => move(task, destination)} remove={() => remove(task)} disabled={busy} />)}
        {tasks.length === 0 && <button className="empty-column" onClick={create} disabled={busy}><Plus size={16} /> Add a task</button>}
      </div>
    </SortableContext>
  </section>
}

function Summary({ data, showPulse }: { data: Intelligence; showPulse: () => void }) {
  const metrics = [
    { label: 'Total tasks', value: data.total, icon: ClipboardList, color: 'neutral' },
    { label: 'Completed', value: data.completed, icon: CircleCheck, color: 'green' },
    { label: 'Overdue', value: data.overdue, icon: CalendarDays, color: 'red' },
    { label: 'Blocked', value: data.blocked.size, icon: LockKeyhole, color: 'brown' },
  ]
  return <section className="summary" aria-label="Workspace summary">
    {metrics.map(({ label, value, icon: Icon, color }) => <div className="metric" key={label}>
      <span className={`metric-icon ${color}`}><Icon size={17} /></span>
      <div><strong>{value}</strong><div>{label}</div></div>
    </div>)}
    <div className="progress">
      <div><span>Completion</span><strong>{data.percent}%</strong></div>
      <progress value={data.percent} max={100} aria-label="Completion percentage" />
      <button className="text-button" onClick={showPulse}>View Project Pulse</button>
    </div>
  </section>
}

function Directory({ table, board, user, mutate, busy, repository }: { table: 'team_members' | 'labels'; board: Board; user: string; mutate: Mutate; busy: boolean; repository: WorkspaceData }) {
  const isTeam = table === 'team_members'
  const items = isTeam ? board.members : board.labels
  const noun = isTeam ? 'member' : 'label'
  const [form, setForm] = useState<{ id?: string; name: string; color: string } | null>(null)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!form?.name.trim()) { setError('Enter a name.'); return }
    try {
      await mutate(() => repository.saveNamed(table, user, form.name, form.color, form.id), `${isTeam ? 'Member' : 'Label'} saved.`)
      setForm(null)
    } catch (failure) { setError(errorText(failure)) }
  }
  return <section className="directory panel">
    <div className="panel-title"><h2>{isTeam ? 'Workspace members' : 'Workspace labels'}</h2>
      <button className="primary" onClick={() => { setError(''); setForm({ name: '', color: '#702c41' }) }}><Plus size={16} /> Add {noun}</button></div>
    {isTeam && <p>Members are assignment records for this guest workspace.</p>}
    {!items.length && <p>No {isTeam ? 'members' : 'labels'} yet.</p>}
    {items.map(item => <div className="directory-row" key={item.id}>{isTeam ?
      <span className="avatars" aria-hidden="true"><span style={{ borderColor: item.color }}>{initials(item.name)}</span></span> :
      <span className="swatch" style={{ backgroundColor: item.color }} />}<strong>{item.name}</strong>
      <button className="secondary" onClick={() => { setError(''); setForm({ ...item }) }}>Edit</button>
      <button className="secondary" onClick={() => { setError(''); setDeleting(item.id) }}>Delete</button></div>)}
    {form && <Modal title={form.id ? `Edit ${noun}` : `Add ${noun}`} close={() => { if (!busy) setForm(null) }}>
      <form className="modal-body stack" onSubmit={save}>
        <label>Name<input data-initial-focus required maxLength={isTeam ? 80 : 40} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        <label>Color<input type="color" value={form.color} onChange={event => setForm({ ...form, color: event.target.value })} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : `Save ${noun}`}</button>
      </form>
    </Modal>}
    {deleting && <Modal title={`Delete ${noun}?`} close={() => { if (!busy) setDeleting(null) }}>
      <div className="modal-body stack"><p>This removes {items.find(item => item.id === deleting)?.name} from all tasks.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy} onClick={() => void mutate(() => repository.removeNamed(table, deleting), 'Deleted.').then(() => setDeleting(null)).catch(reason => setError(errorText(reason)))}>Confirm deletion</button></div>
    </Modal>}
  </section>
}

function preference(key: string) {
  try { return localStorage.getItem(`tempo.ui.${key}`) === '1' } catch { return false }
}
function remember(key: string, value: boolean) {
  try { localStorage.setItem(`tempo.ui.${key}`, value ? '1' : '0') } catch { /* Preferences are optional. */ }
}

export default function App() {
  const [demo, setDemo] = useState(() => new URLSearchParams(window.location.search).get('workspace') === 'demo')
  const [demoVersion, setDemoVersion] = useState(0)
  function switchWorkspace(value: boolean) {
    const url = new URL(window.location.href)
    if (value) url.searchParams.set('workspace', 'demo')
    else url.searchParams.delete('workspace')
    window.history.replaceState(null, '', url)
    setDemo(value)
  }
  return <Workspace key={demo ? `demo-${demoVersion}` : 'guest'} demo={demo} switchWorkspace={switchWorkspace}
    restartDemo={() => { resetDemo(); setDemoVersion(value => value + 1) }} />
}

function Workspace({ demo, switchWorkspace, restartDemo }: {
  demo: boolean; switchWorkspace: (demo: boolean) => void; restartDemo: () => void
}) {
  const repository = demo ? demoData : liveData
  const [view, setView] = useState<View>('Board')
  const [board, setBoard] = useState(emptyBoard)
  const [user, setUser] = useState('')
  const activeUser = useRef('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState<ToastMessage | null>(null)
  const toastId = useRef(0)
  const [failure, setFailure] = useState<{ text: string; retry?: () => void } | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [filters, setFilters] = useState(emptyFilters)
  const [filterOpen, setFilterOpen] = useState(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const [confirmMove, setConfirmMove] = useState<{ task: Task; before: string | null } | null>(null)
  const [dialog, setDialog] = useState<'commands' | 'tour' | 'settings' | 'shortcuts' | 'reset' | null>(null)
  const [collapsed, setCollapsed] = useState(() => preference('sidebar'))
  const [compact, setCompact] = useState(() => preference('compact'))
  const [history, setHistory] = useState<History>({ events: [], loading: true, error: '' })
  const [historyRequested, setHistoryRequested] = useState(false)
  const [historyVersion, setHistoryVersion] = useState(0)
  const [read, setRead] = useState<string[]>([])
  const generation = useRef(0)
  const dataReady = Boolean(user && !loading && !loadError)
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 170, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))

  const connect = useCallback(async () => {
    const ticket = ++generation.current
    setLoading(true)
    setLoadError('')
    try {
      const userId = demo ? demoUser : (await guestSession()).user.id
      if (ticket !== generation.current) return
      if (activeUser.current && activeUser.current !== userId) {
        setBoard(emptyBoard)
        setEditor(null)
      }
      activeUser.current = userId
      const data = await repository.loadBoard()
      if (ticket !== generation.current) return
      setUser(userId)
      setBoard(data)
      try {
        const stored: unknown = JSON.parse(localStorage.getItem(`tempo.read.${userId}`) ?? '[]')
        if (Array.isArray(stored)) setRead(stored.filter((id): id is string => typeof id === 'string'))
      } catch { /* Notification preferences are optional. */ }
    } catch (error) {
      if (ticket === generation.current) setLoadError(errorText(error))
    } finally {
      if (ticket === generation.current) setLoading(false)
    }
  }, [demo, repository])
  const invalidate = useCallback(() => { generation.current++ }, [])
  useEffect(() => {
    const initial = setTimeout(() => { void connect() }, 0)
    const listener = (demo ? null : client)?.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION' || (session && (!activeUser.current || session.user.id === activeUser.current))) return
      invalidate()
      activeUser.current = ''
      setUser('')
      setBoard(emptyBoard)
      setEditor(null)
      setConfirmMove(null)
      setFailure(null)
      setNotice(null)
      setDialog(null)
      setHistory({ events: [], loading: true, error: '' })
      setRead([])
      setLoading(false)
      setLoadError('Your guest session changed. Reconnect to load your workspace.')
    })
    return () => {
      clearTimeout(initial)
      invalidate()
      listener?.data.subscription.unsubscribe()
    }
  }, [connect, demo, invalidate])

  useEffect(() => {
    if (!dataReady || !historyRequested) return
    let active = true
    const { since, until } = historyWindow()
    void repository.loadActivity(since, until).then(events => {
      if (active) setHistory({ events, loading: false, error: '' })
    }, error => {
      if (active) setHistory({ events: [], loading: false, error: errorText(error) })
    })
    return () => { active = false }
  }, [dataReady, historyRequested, historyVersion, repository, user])
  useEffect(() => {
    if (!notice || notice.undo) return
    const timer = window.setTimeout(() => setNotice(null), 5200)
    return () => clearTimeout(timer)
  }, [notice])

  function announce(text: string, undo?: () => void, celebrate?: boolean) {
    setNotice({ id: ++toastId.current, text, undo, celebrate })
  }

  const mutate: Mutate = async (operation, message, optimistic) => {
    if (pending.current) throw new Error('Another change is still saving.')
    const ticket = generation.current
    const previous = board
    pending.current = true
    setBusy(true)
    setNotice(null)
    setFailure(null)
    if (optimistic) setBoard(optimistic)
    let saved = false
    try {
      await operation()
      saved = true
      const data = await repository.loadBoard()
      if (ticket === generation.current) {
        setBoard(data)
        announce(message)
        setHistoryVersion(value => value + 1)
      }
    } catch (error) {
      if (ticket === generation.current) {
        if (!saved && optimistic) setBoard(previous)
        setFailure(saved ? { text: 'Change saved. Refresh the workspace to load the latest data.', retry: () => void connect() } : { text: errorText(error) })
      }
      if (!saved) throw error
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const insights = pulse(board.tasks, board.dependencies)
  const filtered = filterTasks(board, filters)
  const hasFilters = !!(filters.search.trim() || filters.priority || filters.labels.length || filters.members.length)
  const open = (task: Task) => setEditor({ id: task.id, status: task.status })
  const create = (status: Status = 'todo') => setEditor({ id: null, status })
  const active = board.tasks.find(task => task.id === dragging)
  const selected = board.tasks.find(task => task.id === editor?.id)
  const label = demo ? 'Release demo' : 'My workspace'
  const title = view === 'Board' ? 'Task board' : view === 'Pulse' ? 'Project Pulse' : view
  const notifications = dataReady ? insights.attention.map(entry => ({
    id: `due:${entry.task.id}:${entry.task.due_date}:${dueLabel(entry.task)}`,
    title: entry.task.title, description: dueLabel(entry.task), task: entry.task,
  })) : []
  const unread = notifications.filter(item => !read.includes(item.id)).length
  function markRead(ids: string[]) {
    const next = [...new Set([...ids, ...read])]
    setRead(next)
    try { localStorage.setItem(`tempo.read.${user}`, JSON.stringify(next)) } catch { /* Notification preferences are optional. */ }
  }

  function navigate(destination: View) {
    setView(destination)
    setFilterOpen(false)
    if (destination === 'Pulse') setHistoryRequested(true)
  }
  function toggleSidebar() {
    setCollapsed(!collapsed)
    remember('sidebar', !collapsed)
  }
  function toggleDensity() {
    setCompact(!compact)
    remember('compact', !compact)
  }
  function closeTour() {
    remember('tour', true)
    setDialog(null)
  }
  const [firstVisit, setFirstVisit] = useState(() => !demo && !preference('tour'))
  function closeWelcome() { closeTour(); setFirstVisit(false) }
  const commands: Command[] = [
    ...(dataReady && !busy ? [{ id: 'create', title: 'New task', detail: 'Create a task', shortcut: 'N', run: () => create() }] : []),
    ...views.map(item => ({ id: item.name, title: item.name === 'Pulse' ? 'Open Project Pulse' : `Open ${item.name}`, run: () => navigate(item.name) })),
    { id: 'settings', title: 'Settings', run: () => setDialog('settings') },
    { id: 'keys', title: 'Keyboard shortcuts', shortcut: '?', run: () => setDialog('shortcuts') },
    ...(!busy ? [{ id: 'workspace', title: demo ? 'Open my workspace' : 'Explore demo workspace', run: () => switchWorkspace(!demo) }] : []),
  ]
  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || dragging) return
      if (editor || confirmMove || document.querySelector('dialog[open], :popover-open')) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.altKey) {
        event.preventDefault()
        setDialog('commands')
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || (event.target instanceof HTMLElement &&
        (event.target.matches('input, textarea, select') || event.target.isContentEditable))) return
      if (event.key.toLowerCase() === 'n' && dataReady && !busy) {
        event.preventDefault()
        setEditor({ id: null, status: 'todo' })
      }
      if (event.key === '?') { event.preventDefault(); setDialog('shortcuts') }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [busy, confirmMove, dataReady, dragging, editor])

  function requestMove(task: Task, status: Status, before: string | null = null) {
    if (status === 'done' && insights.blocked.has(task.id)) setConfirmMove({ task, before })
    else performMove(task, status, before)
  }

  function performMove(task: Task, status: Status, before: string | null) {
    const source = board.tasks.filter(item => item.status === task.status).sort(taskOrder)
    const sourceIndex = source.findIndex(item => item.id === task.id)
    const oldBefore = source[sourceIndex + 1]?.id ?? null
    const destination = board.tasks.filter(item => item.id !== task.id && item.status === status).sort(taskOrder)
    const index = before ? destination.findIndex(item => item.id === before) : destination.length
    if (index < 0) return
    if (status === task.status && before === oldBefore) return
    destination.splice(index, 0, { ...task, status })
    const speculative = { ...board, tasks: [...board.tasks.filter(item => item.id !== task.id && item.status !== status), ...destination.map((item, i) => ({ ...item, position: (i + 1) * 1024 }))] }
    const run = () => {
      const ticket = generation.current
      const message = status === 'done' && task.status !== 'done' ? 'Task completed.' : `Task moved to ${statusName[status]}.`
      void mutate(() => repository.moveTask(task.id, status, before), message, speculative).then(() => {
        if (ticket !== generation.current) return
        announce(message, () => {
          if (ticket !== generation.current) return
          void mutate(() => repository.moveTask(task.id, task.status, oldBefore), 'Move undone.').catch(() => undefined)
        }, status === 'done' && task.status !== 'done')
      }).catch(error => {
        if (ticket === generation.current) setFailure({ text: errorText(error), retry: run })
      })
    }
    run()
  }
  function drop(event: DragEndEvent) {
    setDragging(null)
    const task = board.tasks.find(item => item.id === event.active.id)
    const target = event.over
    if (!target || !task || target.id === task.id) return
    const status = target.data.current?.status as Status | undefined
    if (!status || (hasFilters && status === task.status)) return
    const column = board.tasks.filter(item => item.status === status).sort(taskOrder)
    const overIndex = column.findIndex(item => item.id === target.id)
    const fromIndex = column.findIndex(item => item.id === task.id)
    const before = hasFilters || overIndex < 0 ? null :
      column[status === task.status && fromIndex < overIndex ? overIndex + 1 : overIndex]?.id ?? null
    requestMove(task, status, before)
  }

  return <MotionConfig reducedMotion="user"><div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''} ${compact ? 'density-compact' : ''}`}>
    <aside className="sidebar">
      <div className="brand"><Mark /><span className="wordmark">tempo<span>.</span></span></div>
      <div className="workspace-picker"><Popup label="Switch workspace" align="start" className="workspace-switch" disabled={busy} content={close => <>
        <p>Workspaces</p>
        <button aria-pressed={!demo} onClick={() => { close(); switchWorkspace(false) }}><LayoutGrid size={16} /> My workspace</button>
        <button aria-pressed={demo} onClick={() => { close(); switchWorkspace(true) }}><FlaskConical size={16} /> Release demo</button>
      </>}><span className="workspace-icon">{demo ? <FlaskConical size={16} /> : <LayoutGrid size={16} />}</span>
        <span className="workspace-picker-copy"><strong>{label}</strong><small>{demo ? 'Browser sandbox' : 'Guest workspace'}</small></span><ChevronDown className="workspace-chevron" size={14} />
      </Popup></div>
      <nav aria-label="Workspace">
        {views.map(({ name, icon: Icon }) => <button key={name} className={view === name ? 'nav active' : 'nav'} aria-current={view === name ? 'page' : undefined}
          title={name} aria-label={name} onClick={() => navigate(name)}><Icon size={18} /><span>{name}</span></button>)}
      </nav>
      <div className="side-footer">
        <button className="nav" aria-label="Settings" title="Settings" onClick={() => setDialog('settings')}><Settings size={18} /><span>Settings</span></button>
        <button className="nav" aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onClick={() => setDialog('shortcuts')}><Keyboard size={18} /><span>Shortcuts</span></button>
      </div>
    </aside>
    <main>
      <div className="topbar">
        <div className="breadcrumb">
          <button className="icon-button collapse-button" title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} onClick={toggleSidebar}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          <span>{label}</span><ChevronRight size={14} /><strong aria-current="page">{view}</strong>
        </div>
        <div className="topbar-actions">
          <button className="command-trigger secondary" aria-label="Open command palette" aria-keyshortcuts="Control+k Meta+k" title="Open command palette" onClick={() => setDialog('commands')}>
            <Search size={16} /><span>Commands</span><kbd>{commandHint}</kbd>
          </button>
          <Popup label={unread ? `Notifications, ${unread} unread` : 'Notifications'} content={close => <>
            <div className="popup-heading"><strong>Notifications</strong>{unread > 0 && <button className="text-button" onClick={() => markRead(notifications.map(item => item.id))}>Mark all read</button>}</div>
            {notifications.length ? notifications.map(item => <button key={item.id} className="notification-item" onClick={() => {
              markRead([item.id]); close(); open(item.task)
            }}>
              <CalendarDays size={16} /><span>{item.title}<small>{item.description}{read.includes(item.id) ? '' : ' · Unread'}</small></span>
            </button>) : <p>No overdue tasks or high-priority tasks due soon.</p>}
          </>}><Bell size={18} />{unread > 0 && <span className="notification-dot" />}</Popup>
          <Popup label="Guest profile" className="profile-button" content={close => <>
            <div className="popup-heading"><strong>{demo ? 'Demo guest' : 'Guest account'}</strong></div>
            <p>{demo ? 'Demo changes stay in this browser.' : 'Your Supabase session is linked to this browser.'}</p>
            <button onClick={() => { close(); setDialog('settings') }}><Settings size={16} /> Settings</button>
            <button onClick={() => { close(); setFirstVisit(false); setDialog('tour') }}><Mark /> Take the tour</button>
            <button onClick={() => { close(); setDialog('shortcuts') }}><Keyboard size={16} /> Keyboard shortcuts</button>
          </>}><span aria-hidden="true">{demo ? 'D' : 'G'}</span></Popup>
        </div>
      </div>
      <header className="workspace-head">
        <div><h1>{title}</h1>{view === 'Board' && <p className="workspace-description">{demo ? 'Coordinate the next onboarding release.' : 'Plan tasks, track progress, and keep work moving.'}</p>}</div>
        <div className="header-actions">
          {view === 'Board' && <><label className="search"><Search size={17} /><input type="search" aria-label="Search task titles" placeholder="Search tasks" value={filters.search} onChange={event => setFilters({ ...filters, search: event.target.value })} /></label>
            <button className="secondary" aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}><SlidersHorizontal size={17} /> Filters</button></>}
          <button className="primary" disabled={!dataReady || busy} aria-keyshortcuts="N" title="New task (N)" onClick={() => create()}><Plus size={20} /> New task</button>
        </div>
      </header>
      <div className="workspace-body">
        {demo && <div className="demo-banner"><FlaskConical size={16} /><span><strong>Demo workspace.</strong> Changes stay in this browser.</span>
          <button className="text-button" disabled={busy} onClick={() => switchWorkspace(false)}>Back to my workspace</button></div>}
        {loading && <BoardSkeleton />}
        {loadError && <div className="banner" role="alert"><div><strong>{client ? 'Workspace connection failed' : 'Connect your Supabase project'}</strong><p>{loadError}</p></div>{client && <button className="secondary" onClick={() => void connect()}>Retry</button>}</div>}
        {loadError && !demo && <WorkspaceWelcome connected={false} demo={() => switchWorkspace(true)} create={() => create()} tour={() => { setFirstVisit(false); setDialog('tour') }} />}
        {failure && <div className="banner" role="alert"><p>{failure.text}</p>{failure.retry && <button className="secondary" disabled={busy} onClick={failure.retry}>Retry</button>}<button className="icon-button" aria-label="Dismiss error" onClick={() => setFailure(null)}><X size={17} /></button></div>}
        {busy && <div className="notice" role="status">Saving…</div>}
        {firstVisit && dataReady && <div className="tour-banner"><Mark /><span>New to Tempo? See how the board and Pulse work.</span>
          <button className="text-button" onClick={() => { setFirstVisit(false); setDialog('tour') }}>Start tour</button>
          <button className="icon-button" title="Skip welcome tour" aria-label="Skip welcome tour" onClick={closeWelcome}><X size={16} /></button></div>}
        {filterOpen && <section className="filters panel" aria-label="Task filters">
          <label>Priority<select value={filters.priority} onChange={event => setFilters({ ...filters, priority: event.target.value })}><option value="">Any priority</option>{priorities.map(value => <option key={value}>{value}</option>)}</select></label>
          <ToggleList legend="Assignees" items={[{ id: 'unassigned', name: 'Unassigned' }, ...board.members]} value={filters.members} onChange={members => setFilters({ ...filters, members })} />
          <ToggleList legend="Labels" items={board.labels} value={filters.labels} onChange={labels => setFilters({ ...filters, labels })} />
          <button className="text-button" onClick={() => setFilters(emptyFilters)}>Clear filters</button>
        </section>}
        {view === 'Board' && dataReady && <Summary data={insights} showPulse={() => navigate('Pulse')} />}
        {view === 'Board' && dataReady && <>
          <div className="board-bar"><h2>Board</h2>{hasFilters ? <span>{filtered.length} of {board.tasks.length} tasks · Filtered moves append to destination <button className="text-button" onClick={() => setFilters(emptyFilters)}>Clear filters</button></span> : <span>{board.tasks.length} {board.tasks.length === 1 ? 'task' : 'tasks'}</span>}</div>
          {!board.tasks.length && !demo && <WorkspaceWelcome connected demo={() => switchWorkspace(true)} create={() => create()} tour={() => setDialog('tour')} />}
          {hasFilters && !filtered.length && <section className="inline-empty"><EmptyArt compact /><p>No tasks match these filters.</p></section>}
          <DndContext sensors={sensors} collisionDetection={args => {
            const pointer = pointerWithin(args)
            if (pointer.length) return [...pointer].sort((a, b) => Number(statuses.includes(a.id as Status)) - Number(statuses.includes(b.id as Status)))
            return args.pointerCoordinates ? [] : rectIntersection(args)
          }} onDragStart={event => setDragging(String(event.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={drop}
            accessibility={{ announcements: {
              onDragStart: ({ active }) => `Picked up ${board.tasks.find(task => task.id === active.id)?.title ?? 'task'}.`,
              onDragOver: ({ over }) => over ? `Over ${statusName[over.data.current?.status as Status]}.` : 'Outside the board.',
              onDragEnd: ({ over }) => over ? 'Drop complete.' : 'Task was not moved.',
              onDragCancel: () => 'Drag cancelled.',
            } }}>
            <div className="board-scroll" tabIndex={0} role="region" aria-label="Scrollable Kanban board"><div className="board">
              {statuses.map(status => <Column key={status} status={status} tasks={filtered.filter(task => task.status === status).sort(taskOrder)}
                board={board} insights={insights} open={open} create={() => create(status)} move={requestMove}
                remove={task => setEditor({ id: task.id, status: task.status, deleting: true })} busy={busy} />)}
            </div></div>
            <DragOverlay>{active && <Card task={active} board={board} blocked={insights.blocked.has(active.id)} />}</DragOverlay>
          </DndContext>
        </>}
        {view === 'Pulse' && dataReady && <PulseView data={insights} board={board} history={history} open={open} retry={() => {
          setHistory(value => ({ ...value, loading: true })); setHistoryVersion(value => value + 1)
        }} />}
        {dataReady && (view === 'Team' || view === 'Labels') && <Directory key={view} table={view === 'Team' ? 'team_members' : 'labels'} board={board} user={user} mutate={mutate} busy={busy} repository={repository} />}
        {!demo && <footer>Clearing browser storage or switching devices may remove access to this guest workspace.</footer>}
      </div>
    </main>
    {editor && (!editor.id || selected) && <TaskEditor key={editor.id ?? 'new'} task={selected} status={editor.status} board={board}
      user={user} busy={busy} blocked={!!selected && insights.blocked.has(selected.id)} mutate={mutate} close={() => setEditor(null)}
      repository={repository} initialDelete={editor.deleting} onComplete={() => announce('Task completed.', undefined, true)} />}
    {confirmMove && <Modal title="Complete blocked task?" close={() => setConfirmMove(null)}>
      <motion.div className="modal-body stack" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }}>
        <p>{confirmMove.task.title} has unfinished prerequisites.</p><button className="primary" onClick={() => { performMove(confirmMove.task, 'done', confirmMove.before); setConfirmMove(null) }}>Move to Done</button>
      </motion.div>
    </Modal>}
    {dialog === 'commands' && <CommandPalette commands={commands} tasks={dataReady ? board.tasks : []} openTask={open} close={() => setDialog(null)} />}
    {dialog === 'tour' && <Walkthrough close={closeTour} demo={!demo && !busy ? () => switchWorkspace(true) : undefined} />}
    {dialog === 'shortcuts' && <Modal title="Keyboard shortcuts" close={() => setDialog(null)}>
      <dl className="modal-body shortcut-list"><div><dt>Open command palette</dt><dd><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd></dd></div>
        <div><dt>Quick-create a task</dt><dd><kbd>N</kbd></dd></div><div><dt>Show keyboard shortcuts</dt><dd><kbd>?</kbd></dd></div>
        <div><dt>Pick up or drop a focused card</dt><dd><kbd>Space</kbd></dd></div><div><dt>Close a dialog or cancel a drag</dt><dd><kbd>Esc</kbd></dd></div></dl>
    </Modal>}
    {dialog === 'settings' && <Modal title="Settings" close={() => setDialog(null)}>
      <div className="modal-body settings-list">
        <label><span><strong>Compact board</strong><small>Reduce spacing in board cards and columns.</small></span><input type="checkbox" checked={compact} onChange={toggleDensity} /></label>
        <label><span><strong>Collapse sidebar</strong><small>Use an icon rail on desktop.</small></span><input type="checkbox" checked={collapsed} onChange={toggleSidebar} /></label>
        {demo && <button className="secondary danger" disabled={busy} onClick={() => setDialog('reset')}>Reset demo workspace</button>}
      </div>
    </Modal>}
    {dialog === 'reset' && <Modal title="Reset demo workspace?" close={() => setDialog('settings')}>
      <div className="modal-body stack"><p>This replaces demo tasks and activity with the original examples.</p>
        <button className="primary" onClick={restartDemo}>Confirm demo reset</button></div>
    </Modal>}
    <Toast message={notice} busy={busy} dismiss={() => setNotice(null)} />
  </div></MotionConfig>
}
