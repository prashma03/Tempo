import { dependencyError, emptyBoard, localDay, validateTask } from './domain'
import type { Board, Task } from './domain'
import type { Comment, WorkspaceActivity, WorkspaceData } from './data'

const key = 'tempo.demo.v1'
export const demoUser = 'tempo-demo'
type DemoState = { board: Board; comments: Record<string, Comment[]>; history: WorkspaceActivity[] }
function exampleBoard(): DemoState {
  const now = new Date()
  const date = (offset: number) => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset))
  const tasks: Task[] = [
    { id: 'trial-copy', title: 'Write trial onboarding copy', description: 'Draft the welcome screen and first-project checklist.', status: 'todo', priority: 'normal', due_date: date(5), position: 1024, created_at: now.toISOString() },
    { id: 'event-schema', title: 'Define onboarding events', description: 'Agree on the event names and properties before instrumenting the funnel.', status: 'todo', priority: 'high', due_date: date(1), position: 2048, created_at: now.toISOString() },
    { id: 'empty-state', title: 'Design the first-project screen', description: 'Create the empty state and primary action for new workspaces.', status: 'in_progress', priority: 'high', due_date: date(-1), position: 1024, created_at: now.toISOString() },
    { id: 'instrument', title: 'Instrument the activation funnel', description: 'Track workspace creation and the first completed task.', status: 'in_progress', priority: 'normal', due_date: date(4), position: 2048, created_at: now.toISOString() },
    { id: 'keyboard', title: 'Review keyboard navigation', description: 'Check focus order and verify the create flow without a mouse.', status: 'in_review', priority: 'normal', due_date: date(2), position: 1024, created_at: now.toISOString() },
    { id: 'tokens', title: 'Publish the design tokens', description: 'Document colors, typography, and spacing for the release.', status: 'done', priority: 'low', due_date: null, position: 1024, created_at: now.toISOString() },
  ]
  return {
    board: {
      ...emptyBoard, tasks,
      members: [{ id: 'maya', name: 'Maya Chen', color: '#8e655e' }, { id: 'jules', name: 'Jules Ortiz', color: '#677c5f' }, { id: 'sam', name: 'Sam Park', color: '#92703b' }],
      labels: [{ id: 'product', name: 'Product', color: '#a46e82' }, { id: 'engineering', name: 'Engineering', color: '#647e72' }, { id: 'accessibility', name: 'Accessibility', color: '#a4733c' }],
      assignments: [{ task_id: 'trial-copy', member_id: 'maya' }, { task_id: 'empty-state', member_id: 'maya' }, { task_id: 'empty-state', member_id: 'jules' }, { task_id: 'event-schema', member_id: 'sam' }, { task_id: 'keyboard', member_id: 'jules' }],
      tags: [{ task_id: 'trial-copy', label_id: 'product' }, { task_id: 'empty-state', label_id: 'product' }, { task_id: 'event-schema', label_id: 'engineering' }, { task_id: 'keyboard', label_id: 'accessibility' }],
      dependencies: [{ task_id: 'instrument', prerequisite_id: 'event-schema' }, { task_id: 'trial-copy', prerequisite_id: 'empty-state' }],
    },
    comments: {}, history: [],
  }
}
let memory: DemoState | undefined
function read(): DemoState {
  try {
    const saved = localStorage.getItem(key)
    if (saved) return JSON.parse(saved) as DemoState
  } catch { /* Storage may be disabled. */ }
  memory ??= exampleBoard()
  return structuredClone(memory)
}
function write(state: DemoState) {
  memory = structuredClone(state)
  try { localStorage.setItem(key, JSON.stringify(state)) } catch { /* Keep this tab usable. */ }
}
export function resetDemo() {
  write(exampleBoard())
  try { localStorage.removeItem(`tempo.read.${demoUser}`) } catch { /* Preferences are optional. */ }
}
function taskById(state: DemoState, id: string) {
  const task = state.board.tasks.find(item => item.id === id)
  if (!task) throw new Error('Task unavailable.')
  return task
}
function event(state: DemoState, id: string, type: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
  state.history.unshift({ id: crypto.randomUUID(), task_id: id, event_type: type, before_state: before, after_state: after, created_at: new Date().toISOString() })
}
export const demoData: WorkspaceData = {
  async loadBoard() { return read().board },
  async saveTask(id, draft, members, labels) {
    const error = validateTask(draft)
    if (error) throw new Error(error)
    const state = read()
    const board = state.board
    const old = id ? taskById(state, id) : null
    const task: Task = {
      ...draft, title: draft.title.trim(), id: old?.id ?? crypto.randomUUID(),
      position: old?.status === draft.status ? old.position : Math.max(0, ...board.tasks.filter(item => item.status === draft.status).map(item => item.position)) + 1024,
      created_at: old?.created_at ?? new Date().toISOString(),
    }
    if (old) board.tasks = board.tasks.map(item => item.id === task.id ? task : item)
    else board.tasks.push(task)
    if (!old || old.title !== task.title || old.description !== task.description || old.status !== task.status ||
      old.priority !== task.priority || old.due_date !== task.due_date) {
      event(state, task.id, !old ? 'created' : old.status === task.status ? 'edited' : 'moved', old, task)
    }
    const assigned = board.assignments.filter(link => link.task_id === task.id).map(link => link.member_id)
    const tagged = board.tags.filter(link => link.task_id === task.id).map(link => link.label_id)
    members.filter(value => !assigned.includes(value)).forEach(member_id => event(state, task.id, 'assigned', null, { member_id }))
    assigned.filter(value => !members.includes(value)).forEach(member_id => event(state, task.id, 'unassigned', { member_id }, null))
    labels.filter(value => !tagged.includes(value)).forEach(label_id => event(state, task.id, 'labeled', null, { label_id }))
    tagged.filter(value => !labels.includes(value)).forEach(label_id => event(state, task.id, 'unlabeled', { label_id }, null))
    board.assignments = [...board.assignments.filter(link => link.task_id !== task.id), ...members.map(member_id => ({ task_id: task.id, member_id }))]
    board.tags = [...board.tags.filter(link => link.task_id !== task.id), ...labels.map(label_id => ({ task_id: task.id, label_id }))]
    write(state)
    return task.id
  },
  async moveTask(id, status, before) {
    const state = read()
    const old = { ...taskById(state, id) }
    const order = state.board.tasks.filter(task => task.status === status).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    const previousIndex = order.findIndex(task => task.id === id)
    const destination = order.filter(task => task.id !== id)
    const index = before ? destination.findIndex(task => task.id === before) : destination.length
    if (index < 0) throw new Error('Drop target unavailable.')
    if (old.status === status && index === previousIndex) return
    const task = taskById(state, id)
    task.status = status
    destination.splice(index, 0, task)
    destination.forEach((item, i) => { item.position = (i + 1) * 1024 })
    event(state, id, 'moved', old, task)
    write(state)
  },
  async changeDependency(id, prerequisite, add) {
    const state = read()
    taskById(state, id)
    taskById(state, prerequisite)
    const edge = { task_id: id, prerequisite_id: prerequisite }
    if (add) {
      const error = dependencyError(state.board.dependencies, id, prerequisite)
      if (error) throw new Error(error)
      state.board.dependencies.push(edge)
    } else {
      const remaining = state.board.dependencies.filter(link => link.task_id !== id || link.prerequisite_id !== prerequisite)
      if (remaining.length === state.board.dependencies.length) return
      state.board.dependencies = remaining
    }
    event(state, id, add ? 'dependency_added' : 'dependency_removed', add ? null : edge, add ? edge : null)
    write(state)
  },
  async removeTask(id) {
    const state = read()
    const task = taskById(state, id)
    const board = state.board
    board.tasks = board.tasks.filter(item => item.id !== id)
    board.assignments = board.assignments.filter(link => link.task_id !== id)
    board.tags = board.tags.filter(link => link.task_id !== id)
    board.dependencies = board.dependencies.filter(link => link.task_id !== id && link.prerequisite_id !== id)
    delete board.counts[id]
    delete state.comments[id]
    event(state, id, 'deleted', task, null)
    write(state)
  },
  async saveNamed(table, _user, name, color, id) {
    const state = read()
    const list = table === 'labels' ? state.board.labels : state.board.members
    const value = name.trim()
    if (!value) throw new Error('Enter a name.')
    if (table === 'labels' && list.some(item => item.id !== id && item.name.toLowerCase() === value.toLowerCase())) throw new Error('A label with that name already exists.')
    const existing = list.find(item => item.id === id)
    if (existing) Object.assign(existing, { name: value, color })
    else list.push({ id: crypto.randomUUID(), name: value, color })
    write(state)
  },
  async removeNamed(table, id) {
    const state = read()
    if (table === 'labels') {
      state.board.labels = state.board.labels.filter(item => item.id !== id)
      state.board.tags = state.board.tags.filter(link => link.label_id !== id)
    } else {
      state.board.members = state.board.members.filter(item => item.id !== id)
      state.board.assignments = state.board.assignments.filter(link => link.member_id !== id)
    }
    write(state)
  },
  async addComment(_user, task, body) {
    const state = read()
    taskById(state, task)
    const comments = state.comments[task] ??= []
    if (!body.trim() || body.trim().length > 4000) throw new Error('Enter a comment up to 4,000 characters.')
    comments.push({ id: crypto.randomUUID(), body: body.trim(), created_at: new Date().toISOString() })
    state.board.counts[task] = comments.length
    write(state)
  },
  async loadDetails(task) {
    const state = read()
    return { comments: state.comments[task] ?? [], activity: state.history.filter(item => item.task_id === task) }
  },
  async loadActivity(since, until) {
    return read().history.filter(item => item.created_at >= since && item.created_at < until)
  },
}
