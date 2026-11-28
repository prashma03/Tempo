import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Activity, ArrowDown, CalendarDays, Check, Circle, CircleCheck, ClipboardList, GripVertical, LayoutGrid, LockKeyhole, MessageSquare, Plus, Search, SlidersHorizontal, Tags, Users, X } from 'lucide-react'
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, rectIntersection, useDroppable, useSensor, useSensors } from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { MotionConfig, motion } from 'motion/react'
import { client, guestSession, loadBoard, moveTask, removeNamed, saveNamed } from './data'
import { dueLabel, emptyBoard, emptyFilters, errorText, filterTasks, priorities, pulse, statusName, statuses } from './domain'
import type { Board, Mutate, Status, Task } from './domain'
import { Modal, ToggleList } from './Controls'
import { TaskEditor } from './TaskEditor'

const views = [
  { name: 'Board', icon: LayoutGrid },
  { name: 'Pulse', icon: Activity },
  { name: 'Team', icon: Users },
  { name: 'Labels', icon: Tags },
] as const
type View = typeof views[number]['name']
type Editor = { id: string | null; status: Status }
type Intelligence = ReturnType<typeof pulse>
const taskOrder = (a: Task, b: Task) => a.position - b.position || a.id.localeCompare(b.id)
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()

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
      <span className={`badge priority-${task.priority}`}>{task.priority}</span>
      {blocked && <span className="badge warning"><LockKeyhole size={12} /> Blocked</span>}
      {due && <span className={`badge ${due === 'Overdue' ? 'warning' : ''}`} title={task.due_date ?? undefined}><CalendarDays size={13} /> {due}</span>}
      {labels.map(label => <span className="badge" key={label.id}><i style={{ background: label.color }} />{label.name}</span>)}
    </div>
    {(members.length > 0 || count > 0) && <div className="card-foot">
      <div className="avatars">{members.map(member => <span key={member.id} title={member.name} aria-label={member.name} style={{ borderColor: member.color }}>{initials(member.name)}</span>)}</div>
      {count > 0 && <span className="comment-count" aria-label={`${count} comments`}><MessageSquare size={14} /> {count}</span>}
    </div>}
  </article>
}

function SortableCard({ task, board, blocked, open, disabled }: { task: Task; board: Board; blocked: boolean; open: () => void; disabled: boolean }) {
  const item = useSortable({ id: task.id, data: { status: task.status }, disabled })
  const t = item.transform
  return <div ref={item.setNodeRef} className={item.isOver && !item.isDragging ? 'drop-card' : undefined}
    style={{ transform: t ? `translate3d(${t.x}px,${t.y}px,0)` : undefined, transition: item.transition, opacity: item.isDragging ? 0.3 : 1 }}>
    <Card task={task} board={board} blocked={blocked} open={open} handle={
      <button ref={item.setActivatorNodeRef} className="icon-button grip" {...item.attributes} {...item.listeners}
        disabled={disabled} aria-label={`Drag ${task.title}`}><GripVertical size={17} /></button>
    } />
  </div>
}

function Column({ status, tasks, board, insights, open, create, busy }: {
  status: Status; tasks: Task[]; board: Board; insights: Intelligence; open: (task: Task) => void; create: () => void; busy: boolean
}) {
  const column = useDroppable({ id: status, data: { status } })
  return <section ref={column.setNodeRef} className={`column ${column.isOver ? 'drop-column' : ''}`} aria-label={statusName[status]}>
    <h2 className="column-head"><span className={`status-dot ${status}`} />{statusName[status]} <span className="count">{tasks.length}</span>
      <button className="icon-button column-plus" aria-label={`Add task to ${statusName[status]}`} disabled={busy} onClick={create}><Plus size={17} /></button>
    </h2>
    <SortableContext items={tasks.map(task => task.id)} strategy={verticalListSortingStrategy}>
      <div className="column-items">
        {tasks.map(task => <SortableCard key={task.id} task={task} board={board} blocked={insights.blocked.has(task.id)} open={() => open(task)} disabled={busy} />)}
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

function PulseView({ data, open }: { data: Intelligence; open: (task: Task) => void }) {
  return <div className="pulse-view">
    <div className="pulse-intro"><Activity size={23} /><div><h2>What to work on next</h2><p>Ranked by priority, deadlines, and the work each task unlocks.</p></div></div>
    <p className="pulse-counts">{data.soon} due within three days · {data.high} high-priority open</p>
    {data.recommendations.length ? <div className="recommendations">
      {data.recommendations.map(entry => <article className="panel" key={entry.task.id}>
        <div className="panel-title"><button className="text-button" onClick={() => open(entry.task)}>{entry.task.title}</button><span className="badge">{entry.score} points</span></div>
        <dl>{Object.entries(entry.points).map(([reason, points]) => <div key={reason}><dt>{reason}</dt><dd>+{points}</dd></div>)}</dl>
        <p>{entry.immediate} directly unblocked · {entry.downstream} unfinished downstream</p>
      </article>)}
    </div> : <p className="panel">{!data.total ? 'Add your first task to see recommendations.' : data.total === data.completed ? 'All tasks are complete.' : 'Every open task is blocked. Review its prerequisites in the task details.'}</p>}
    <div className="pulse-lists">
      <section className="panel"><h2>Bottlenecks</h2>{data.bottlenecks.length ? data.bottlenecks.map(entry => <div className="pulse-row" key={entry.task.id}><button className="text-button" onClick={() => open(entry.task)}>{entry.task.title}</button><small>{entry.immediate} directly unblocked · {entry.downstream} downstream</small></div>) : <p>No bottlenecks.</p>}</section>
      <section className="panel"><h2>Deadline attention</h2>{data.attention.length ? data.attention.map(entry => <div className="pulse-row" key={entry.task.id}><button className="text-button" onClick={() => open(entry.task)}>{entry.task.title}</button><small>{dueLabel(entry.task)} · {entry.task.due_date}</small></div>) : <p>No deadlines need attention.</p>}</section>
    </div>
  </div>
}

function Directory({ table, board, user, mutate, busy }: { table: 'team_members' | 'labels'; board: Board; user: string; mutate: Mutate; busy: boolean }) {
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
      await mutate(() => saveNamed(table, user, form.name, form.color, form.id), `${isTeam ? 'Member' : 'Label'} saved.`)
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
        <button className="primary" disabled={busy} onClick={() => void mutate(() => removeNamed(table, deleting), 'Deleted.').then(() => setDeleting(null)).catch(reason => setError(errorText(reason)))}>Confirm deletion</button></div>
    </Modal>}
  </section>
}

export default function App() {
  const [view, setView] = useState<View>('Board')
  const [board, setBoard] = useState(emptyBoard)
  const [user, setUser] = useState('')
  const activeUser = useRef('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState<{ text: string; retry?: () => void } | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [filters, setFilters] = useState(emptyFilters)
  const [filterOpen, setFilterOpen] = useState(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const [confirmMove, setConfirmMove] = useState<{ task: Task; before: string | null } | null>(null)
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
      const session = await guestSession()
      if (ticket !== generation.current) return
      if (activeUser.current && activeUser.current !== session.user.id) {
        setBoard(emptyBoard)
        setEditor(null)
      }
      activeUser.current = session.user.id
      const data = await loadBoard()
      if (ticket !== generation.current) return
      setUser(session.user.id)
      setBoard(data)
    } catch (error) {
      if (ticket === generation.current) setLoadError(errorText(error))
    } finally {
      if (ticket === generation.current) setLoading(false)
    }
  }, [])
  const invalidate = useCallback(() => { generation.current++ }, [])
  useEffect(() => {
    const initial = setTimeout(() => { void connect() }, 0)
    const listener = client?.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION' || (session && (!activeUser.current || session.user.id === activeUser.current))) return
      invalidate()
      activeUser.current = ''
      setUser('')
      setBoard(emptyBoard)
      setEditor(null)
      setConfirmMove(null)
      setFailure(null)
      setLoading(false)
      setLoadError('Your guest session changed. Reconnect to load your workspace.')
    })
    return () => {
      clearTimeout(initial)
      invalidate()
      listener?.data.subscription.unsubscribe()
    }
  }, [connect, invalidate])

  const mutate: Mutate = async (operation, message, optimistic) => {
    if (pending.current) throw new Error('Another change is still saving.')
    const ticket = generation.current
    const previous = board
    pending.current = true
    setBusy(true)
    setNotice('')
    setFailure(null)
    if (optimistic) setBoard(optimistic)
    let saved = false
    try {
      await operation()
      saved = true
      const data = await loadBoard()
      if (ticket === generation.current) {
        setBoard(data)
        setNotice(message)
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

  function performMove(task: Task, status: Status, before: string | null) {
    const destination = board.tasks.filter(item => item.id !== task.id && item.status === status).sort(taskOrder)
    const index = before ? destination.findIndex(item => item.id === before) : destination.length
    if (index < 0) return
    destination.splice(index, 0, { ...task, status })
    const speculative = { ...board, tasks: [...board.tasks.filter(item => item.id !== task.id && item.status !== status), ...destination.map((item, i) => ({ ...item, position: (i + 1) * 1024 }))] }
    const run = () => {
      const ticket = generation.current
      void mutate(() => moveTask(task.id, status, before), `Task moved to ${statusName[status]}.`, speculative).catch(error => {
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
    if (status === 'done' && insights.blocked.has(task.id)) setConfirmMove({ task, before })
    else performMove(task, status, before)
  }

  return <MotionConfig reducedMotion="user"><div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="wordmark">tempo<span>.</span></span><span className="tagline">Find your flow.</span></div>
      <nav aria-label="Workspace">
        {views.map(({ name, icon: Icon }) => <button key={name} className={view === name ? 'nav active' : 'nav'} aria-current={view === name ? 'page' : undefined} onClick={() => { setView(name); setFilterOpen(false) }}><Icon size={18} />{name}</button>)}
      </nav>
      <div className="side-footer"><span className="guest-icon"><Circle size={16} /></span><div><strong>Guest workspace</strong><small>Private to this browser</small></div></div>
    </aside>
    <main>
      <header className="workspace-head">
        <div><div className="eyebrow">My workspace</div><h1>{view === 'Board' ? 'Task board' : view === 'Pulse' ? 'Project Pulse' : view}</h1></div>
        <div className="header-actions">
          {view === 'Board' && <><label className="search"><Search size={17} /><input type="search" aria-label="Search task titles" placeholder="Search tasks" value={filters.search} onChange={event => setFilters({ ...filters, search: event.target.value })} /></label>
            <button className="secondary" aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}><SlidersHorizontal size={17} /> Filters</button></>}
          <button className="primary" disabled={!dataReady || busy} onClick={() => create()}><Plus size={20} /> New task</button>
        </div>
      </header>
      <div className="workspace-body">
        {loading && <div className="panel skeleton" role="status">Loading workspace…</div>}
        {loadError && <div className="banner" role="alert"><div><strong>{client ? 'Workspace connection failed' : 'Connect your Supabase project'}</strong><p>{loadError}</p></div>{client && <button className="secondary" onClick={() => void connect()}>Retry</button>}</div>}
        {failure && <div className="banner" role="alert"><p>{failure.text}</p>{failure.retry && <button className="secondary" disabled={busy} onClick={failure.retry}>Retry</button>}<button className="icon-button" aria-label="Dismiss error" onClick={() => setFailure(null)}><X size={17} /></button></div>}
        <div className="notice" role="status">{busy ? 'Saving…' : notice && <><Check size={16} />{notice}</>}</div>
        {filterOpen && <section className="filters panel" aria-label="Task filters">
          <label>Priority<select value={filters.priority} onChange={event => setFilters({ ...filters, priority: event.target.value })}><option value="">Any priority</option>{priorities.map(value => <option key={value}>{value}</option>)}</select></label>
          <ToggleList legend="Assignees" items={[{ id: 'unassigned', name: 'Unassigned' }, ...board.members]} value={filters.members} onChange={members => setFilters({ ...filters, members })} />
          <ToggleList legend="Labels" items={board.labels} value={filters.labels} onChange={labels => setFilters({ ...filters, labels })} />
          <button className="text-button" onClick={() => setFilters(emptyFilters)}>Clear filters</button>
        </section>}
        {(view === 'Board' || view === 'Pulse') && <Summary data={insights} showPulse={() => { setView('Pulse'); setFilterOpen(false) }} />}
        {view === 'Board' && <>
          <div className="board-bar"><h2>Kanban board</h2>{hasFilters ? <span>{filtered.length} of {board.tasks.length} tasks · Filtered moves append to destination <button className="text-button" onClick={() => setFilters(emptyFilters)}>Clear filters</button></span> : <span><ArrowDown size={14} /> Drag to move tasks</span>}</div>
          {dataReady && !board.tasks.length && <p className="board-hint">Start with your first task. Add it to any column below.</p>}
          {hasFilters && !filtered.length && <p className="board-hint">No tasks match these filters.</p>}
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
            <div className="board-scroll"><div className="board">
              {statuses.map(status => <Column key={status} status={status} tasks={filtered.filter(task => task.status === status).sort(taskOrder)}
                board={board} insights={insights} open={open} create={() => create(status)} busy={!dataReady || busy} />)}
            </div></div>
            <DragOverlay>{active && <Card task={active} board={board} blocked={insights.blocked.has(active.id)} />}</DragOverlay>
          </DndContext>
        </>}
        {view === 'Pulse' && dataReady && <PulseView data={insights} open={open} />}
        {dataReady && (view === 'Team' || view === 'Labels') && <Directory key={view} table={view === 'Team' ? 'team_members' : 'labels'} board={board} user={user} mutate={mutate} busy={busy} />}
        <footer>Clearing browser storage or switching devices may remove access to this guest workspace.</footer>
      </div>
    </main>
    {editor && (!editor.id || selected) && <TaskEditor key={editor.id ?? 'new'} task={selected} status={editor.status} board={board}
      user={user} busy={busy} blocked={!!selected && insights.blocked.has(selected.id)} mutate={mutate} close={() => setEditor(null)} />}
    {confirmMove && <Modal title="Complete blocked task?" close={() => setConfirmMove(null)}>
      <motion.div className="modal-body stack" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }}>
        <p>{confirmMove.task.title} has unfinished prerequisites.</p><button className="primary" onClick={() => { performMove(confirmMove.task, 'done', confirmMove.before); setConfirmMove(null) }}>Move to Done</button>
      </motion.div>
    </Modal>}
  </div></MotionConfig>
}
