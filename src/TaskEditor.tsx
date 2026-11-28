import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ChevronRight, Plus, Trash2 } from 'lucide-react'
import { Modal, ToggleList } from './Controls'
import { addComment, changeDependency, loadDetails, removeTask, saveTask } from './data'
import type { Activity, WorkspaceData } from './data'
import { dependencyError, errorText, priorities, statusName, statuses, validateTask } from './domain'
import type { Board, Draft, Mutate, Status, Task } from './domain'

function stamp(iso: string) {
  const date = new Date(iso)
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000))
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  const relative = minutes < 60 ? formatter.format(-minutes, 'minute') : minutes < 1440 ?
    formatter.format(-Math.floor(minutes / 60), 'hour') : formatter.format(-Math.floor(minutes / 1440), 'day')
  return <time dateTime={iso} title={date.toLocaleString()}>{relative}</time>
}

function activityText(event: Activity, board: Board) {
  const state = event.after_state ?? event.before_state ?? {}
  const member = board.members.find(value => value.id === state.member_id)?.name ?? 'member'
  const label = board.labels.find(value => value.id === state.label_id)?.name ?? 'label'
  const prerequisite = board.tasks.find(value => value.id === state.prerequisite_id)?.title ?? 'prerequisite'
  if (event.event_type === 'assigned') return `Assigned ${member}`
  if (event.event_type === 'unassigned') return `Unassigned ${member}`
  if (event.event_type === 'labeled') return `Added label ${label}`
  if (event.event_type === 'unlabeled') return `Removed label ${label}`
  if (event.event_type === 'dependency_added') return `Added prerequisite ${prerequisite}`
  if (event.event_type === 'dependency_removed') return `Removed prerequisite ${prerequisite}`
  if (event.event_type === 'created') return 'Created task'
  if (event.event_type === 'deleted') return 'Deleted task'
  const before = event.before_state ?? {}
  const after = event.after_state ?? {}
  const move = event.event_type !== 'moved' ? '' : before.status === after.status ?
    `Reordered within ${statusName[after.status as Status]}` :
    `Moved from ${statusName[before.status as Status]} to ${statusName[after.status as Status]}`
  const edits = ['title', 'description', 'priority', 'due_date'].filter(field => before[field] !== after[field])
    .map(field => field === 'description' ? 'Updated description' :
      `Changed ${field.replace('_', ' ')} from “${before[field] ?? 'none'}” to “${after[field] ?? 'none'}”`)
  return [move, ...edits].filter(Boolean).join('. ') || 'Edited task'
}

export function TaskEditor({ task, status, board, user, busy, blocked, mutate, close, repository, initialDelete, onComplete }: {
  task?: Task; status: Status; board: Board; user: string; busy: boolean; blocked: boolean; mutate: Mutate; close: () => void
  repository?: WorkspaceData; initialDelete?: boolean; onComplete?: () => void
}) {
  const taskId = task?.id
  const [draft, setDraft] = useState<Draft>(task ? {
    title: task.title, description: task.description, status: task.status, priority: task.priority, due_date: task.due_date,
  } : { title: '', description: '', status, priority: 'normal', due_date: null })
  const [members, setMembers] = useState(() => board.assignments.filter(link => link.task_id === taskId).map(link => link.member_id))
  const [labels, setLabels] = useState(() => board.tags.filter(link => link.task_id === taskId).map(link => link.label_id))
  const [error, setError] = useState('')
  const [detailsError, setDetailsError] = useState('')
  const [details, setDetails] = useState<Awaited<ReturnType<typeof loadDetails>> | null>(null)
  const [detailVersion, refreshDetails] = useState(0)
  const [tab, setTab] = useState<'Details' | 'Comments' | 'Activity'>('Details')
  const [comment, setComment] = useState('')
  const [prerequisite, setPrerequisite] = useState('')
  const [confirm, setConfirm] = useState<'delete' | 'complete' | null>(initialDelete ? 'delete' : null)
  const prerequisites = board.dependencies.filter(edge => edge.task_id === taskId)
  const dependents = board.dependencies.filter(edge => edge.prerequisite_id === taskId)
  const currentMembers = members.filter(id => board.members.some(member => member.id === id))
  const currentLabels = labels.filter(id => board.labels.some(label => label.id === id))

  useEffect(() => {
    if (!taskId) return
    let current = true
    void (repository?.loadDetails ?? loadDetails)(taskId).then(data => {
      if (current) {
        setDetails(data)
        setDetailsError('')
      }
    }).catch(failure => {
      if (current) setDetailsError(errorText(failure))
    })
    return () => { current = false }
  }, [taskId, detailVersion, repository])
  async function update(operation: () => Promise<unknown>, message: string, after?: () => void, optimistic?: Board) {
    setError('')
    try {
      await mutate(operation, message, optimistic)
      refreshDetails(version => version + 1)
      after?.()
    } catch (failure) { setError(errorText(failure)) }
  }
  function save() {
    const payload = { ...draft, title: draft.title.trim() }
    const position = task?.status === draft.status ? task.position :
      Math.max(0, ...board.tasks.filter(item => item.status === draft.status).map(item => item.position)) + 1024
    const optimistic = task ? {
      ...board,
      tasks: board.tasks.map(item => item.id === task.id ? { ...task, ...payload, position } : item),
      assignments: [...board.assignments.filter(link => link.task_id !== taskId), ...currentMembers.map(member_id => ({ member_id, task_id: task.id }))],
      tags: [...board.tags.filter(link => link.task_id !== taskId), ...currentLabels.map(label_id => ({ label_id, task_id: task.id }))],
    } : undefined
    void update(() => (repository?.saveTask ?? saveTask)(taskId ?? null, payload, currentMembers, currentLabels), task ? 'Task updated.' : 'Task created.', () => {
      if (payload.status === 'done' && task?.status !== 'done') onComplete?.()
      close()
    }, optimistic)
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    const validation = validateTask(draft)
    if (validation) { setError(validation); return }
    if (blocked && draft.status === 'done') setConfirm('complete')
    else save()
  }
  function link() {
    if (!taskId || !prerequisite) return
    const validation = dependencyError(board.dependencies, taskId, prerequisite)
    if (validation) { setError(validation); return }
    void update(() => (repository?.changeDependency ?? changeDependency)(taskId, prerequisite, true), 'Prerequisite added.', () => setPrerequisite(''))
  }
  const confirmation = confirm && <Modal title={confirm === 'delete' ? 'Delete this task?' : 'Complete blocked task?'}
    close={() => { if (!busy) { if (initialDelete) close(); else setConfirm(null) } }}>
    <div className="modal-body stack"><p>{confirm === 'delete' ? 'This permanently removes the task and its related comments and links.' : 'This task still has unfinished prerequisites.'}</p>
      {initialDelete && error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy} onClick={() => {
        if (!initialDelete) setConfirm(null)
        if (confirm === 'delete' && taskId) void update(() => (repository?.removeTask ?? removeTask)(taskId), 'Task deleted.', close)
        else save()
      }}>{confirm === 'delete' ? 'Confirm deletion' : 'Move to Done'}</button></div>
  </Modal>
  if (initialDelete) return confirmation
  return <Modal drawer={!!task} className={task ? undefined : 'quick-create'} title={task ? 'Task details' : 'New task'} close={() => { if (!busy) close() }}>
    <div className="editor-breadcrumb"><span>Board</span><ChevronRight size={14} /><strong>{statusName[task?.status ?? status]}</strong></div>
    {task && <div className="drawer-tabs" role="group" aria-label="Task sections">
      {(['Details', 'Comments', 'Activity'] as const).map(name => <button key={name} className={tab === name ? 'selected' : ''} aria-pressed={tab === name}
        onClick={() => { setTab(name); setError('') }}>{name}{name === 'Comments' && board.counts[task.id] ? ` (${board.counts[task.id]})` : ''}</button>)}
    </div>}
    <div className="drawer-content">
      {error && <p className="error" role="alert">{error}</p>}
      {tab === 'Details' && <>
        <form className="stack" onSubmit={submit}>
          <label>Title<input data-initial-focus required maxLength={160} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="What needs to get done?" /></label>
          <label>Description<textarea rows={4} maxLength={10000} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} placeholder="Add context" /></label>
          <div className="form-grid">
            <label>Status<select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value as Status })}>{statuses.map(value => <option value={value} key={value}>{statusName[value]}</option>)}</select></label>
            <label>Priority<select value={draft.priority} onChange={event => setDraft({ ...draft, priority: event.target.value as Draft['priority'] })}>{priorities.map(value => <option value={value} key={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select></label>
          </div>
          <label>Due date<input type="date" value={draft.due_date ?? ''} onChange={event => setDraft({ ...draft, due_date: event.target.value || null })} /></label>
          <div className="form-grid">
            <ToggleList legend="Assignees" items={board.members} value={currentMembers} onChange={setMembers} />
            <ToggleList legend="Labels" items={board.labels} value={currentLabels} onChange={setLabels} />
          </div>
          <div className="form-actions">{!task && <button className="secondary" type="button" disabled={busy} onClick={close}>Cancel</button>}
            <button className="primary" disabled={busy}>{busy ? 'Saving…' : task ? 'Save task' : 'Create task'}</button>
            {task && <button className="secondary danger" type="button" disabled={busy} onClick={() => setConfirm('delete')}><Trash2 size={16} /> Delete</button>}</div>
        </form>
        {task && <section className="dependencies">
          <h3>Dependencies</h3>
          <p>{blocked ? 'Blocked by unfinished prerequisites.' : 'Prerequisites should finish before this task.'}</p>
          <h4>Prerequisites</h4>
          {prerequisites.length ? <ul>{prerequisites.map(edge => {
            const item = board.tasks.find(candidate => candidate.id === edge.prerequisite_id)
            return <li key={edge.prerequisite_id}><div>{item?.title}<small>{item && statusName[item.status]}</small></div>
              <button className="secondary" disabled={busy} onClick={() => void update(() => (repository?.changeDependency ?? changeDependency)(task.id, edge.prerequisite_id, false), 'Prerequisite removed.')} aria-label={`Remove prerequisite ${item?.title ?? ''}`}>Remove</button></li>
          })}</ul> : <p>No prerequisites.</p>}
          <div className="inline-form"><select aria-label="Select prerequisite" value={prerequisite} onChange={event => setPrerequisite(event.target.value)}>
            <option value="">Select a task</option>{board.tasks.filter(item => item.id !== taskId && !prerequisites.some(edge => edge.prerequisite_id === item.id)).map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
          </select><button className="secondary" disabled={busy || !prerequisite} onClick={link}><Plus size={16} /> Add</button></div>
          <h4>Dependent tasks</h4>
          {dependents.length ? <ul>{dependents.map(edge => {
            const item = board.tasks.find(candidate => candidate.id === edge.task_id)
            return <li key={edge.task_id}>{item?.title}<small>{item && statusName[item.status]}</small></li>
          })}</ul> : <p>No dependent tasks.</p>}
        </section>}
      </>}
      {tab !== 'Details' && detailsError && <div className="banner" role="alert"><p>{detailsError}</p><button className="secondary" onClick={() => { setDetailsError(''); refreshDetails(version => version + 1) }}>Retry</button></div>}
      {tab !== 'Details' && !details && !detailsError && <p role="status">Loading {tab.toLowerCase()}…</p>}
      {tab === 'Comments' && task && <>
        <form className="stack" onSubmit={event => { event.preventDefault(); if (comment.trim()) void update(() => (repository?.addComment ?? addComment)(user, task.id, comment), 'Comment posted.', () => setComment('')) }}>
          <label>New comment<textarea required rows={3} maxLength={4000} value={comment} onChange={event => setComment(event.target.value)} /></label>
          <button className="primary" disabled={busy || !comment.trim()}>Post comment</button>
        </form>
        {details?.comments.length === 0 && <p>No comments yet.</p>}
        <ol className="timeline">{details?.comments.map(item => <li key={item.id}><div><strong>You</strong> {stamp(item.created_at)}</div><p>{item.body}</p></li>)}</ol>
      </>}
      {tab === 'Activity' && <>
        {details?.activity.length === 0 && <p>No activity yet.</p>}
        <ol className="timeline">{details?.activity.map(item => <li key={item.id}><strong>{activityText(item, board)}</strong> {stamp(item.created_at)}</li>)}</ol>
      </>}
    </div>
    {confirmation}
  </Modal>
}
