export const statuses = ['todo', 'in_progress', 'in_review', 'done'] as const
export type Status = typeof statuses[number]
export const statusName: Record<Status, string> = { todo: 'To Do', in_progress: 'In Progress', in_review: 'In Review', done: 'Done' }
export const priorities = ['low', 'normal', 'high'] as const
export type Priority = typeof priorities[number]
export type Task = {
  id: string
  title: string
  description: string
  status: Status
  priority: Priority
  due_date: string | null
  position: number
  created_at: string
}
export type Draft = Pick<Task, 'title' | 'description' | 'status' | 'priority' | 'due_date'>
export type Named = { id: string; name: string; color: string }
export type Edge = { task_id: string; prerequisite_id: string }
export type Board = {
  tasks: Task[]
  members: Named[]
  labels: Named[]
  assignments: { task_id: string; member_id: string }[]
  tags: { task_id: string; label_id: string }[]
  dependencies: Edge[]
  counts: Record<string, number>
}
export type Mutate = (operation: () => Promise<unknown>, message: string, optimistic?: Board) => Promise<void>
export const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.'
export const emptyBoard: Board = { tasks: [], members: [], labels: [], assignments: [], tags: [], dependencies: [], counts: {} }
export type Filters = { search: string; priority: string; members: string[]; labels: string[] }
export const emptyFilters: Filters = { search: '', priority: '', members: [], labels: [] }
export function filterTasks(board: Board, filters: Filters) {
  return board.tasks.filter(task => {
    const members = board.assignments.filter(link => link.task_id === task.id)
    return task.title.toLowerCase().includes(filters.search.trim().toLowerCase()) &&
      (!filters.priority || filters.priority === task.priority) &&
      (!filters.members.length || filters.members.some(id => id === 'unassigned' ? !members.length : members.some(link => link.member_id === id))) &&
      (!filters.labels.length || board.tags.some(link => link.task_id === task.id && filters.labels.includes(link.label_id)))
  })
}
export function validateTask(draft: Draft) {
  if (!draft.title.trim() || draft.title.trim().length > 160) return 'Enter a title between 1 and 160 characters.'
  if (draft.description.length > 10000) return 'Keep the description within 10,000 characters.'
  return ''
}
export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}
export function daysUntil(date: string | null, today = localDay()) {
  return date ? (Date.parse(date) - Date.parse(today)) / 86400000 : Infinity
}
export function dueLabel(task: Task, today = localDay()) {
  if (!task.due_date) return ''
  const days = daysUntil(task.due_date, today)
  if (task.status === 'done' || days > 3) return task.due_date
  if (days < 0) return 'Overdue'
  return days === 0 ? 'Due today' : 'Due soon'
}
function outgoing(edges: Edge[]) {
  const links = new Map<string, string[]>()
  for (const edge of edges) {
    const neighbors = links.get(edge.prerequisite_id) ?? []
    neighbors.push(edge.task_id)
    links.set(edge.prerequisite_id, neighbors)
  }
  return links
}
function reachable(start: string, links: Map<string, string[]>, allowed?: Set<string>) {
  const visited = new Set([start])
  const pending = [start]
  while (pending.length) {
    for (const id of links.get(pending.pop()!) ?? []) {
      if (visited.has(id) || (allowed && !allowed.has(id))) continue
      visited.add(id)
      pending.push(id)
    }
  }
  visited.delete(start)
  return visited
}
export function dependencyError(edges: Edge[], task: string, prerequisite: string) {
  if (task === prerequisite) return 'A task cannot depend on itself.'
  if (edges.some(edge => edge.task_id === task && edge.prerequisite_id === prerequisite)) return 'That prerequisite is already linked.'
  return reachable(task, outgoing(edges)).has(prerequisite) ? 'That prerequisite would create a cycle.' : ''
}
export function pulse(tasks: Task[], edges: Edge[], today = localDay()) {
  const open = tasks.filter(task => task.status !== 'done')
  const ids = new Set(open.map(task => task.id))
  const links = outgoing(edges)
  const unfinished = new Map<string, Set<string>>()
  for (const edge of edges) {
    if (!ids.has(edge.task_id) || !ids.has(edge.prerequisite_id)) continue
    const prerequisites = unfinished.get(edge.task_id) ?? new Set<string>()
    prerequisites.add(edge.prerequisite_id)
    unfinished.set(edge.task_id, prerequisites)
  }
  const entries = open.map(task => {
    const days = daysUntil(task.due_date, today)
    const downstream = reachable(task.id, links, ids).size
    const immediate = new Set(links.get(task.id)?.filter(id => unfinished.get(id)?.size === 1)).size
    const points = {
      Priority: { low: 5, normal: 15, high: 30 }[task.priority],
      Urgency: days < 0 ? 40 : days === 0 ? 30 : days <= 3 ? 20 : days <= 7 ? 10 : 0,
      'Immediate unblock': Math.min(30, 5 * immediate),
      'Downstream reach': Math.min(15, 2 * downstream),
    }
    return { task, days, downstream, immediate, points, score: Object.values(points).reduce((a, b) => a + b), blocked: unfinished.has(task.id) }
  })
  const completed = tasks.length - open.length
  return {
    total: tasks.length, completed, percent: tasks.length ? Math.round(100 * completed / tasks.length) : 0,
    overdue: entries.filter(entry => entry.days < 0).length,
    soon: entries.filter(entry => entry.days >= 0 && entry.days <= 3).length,
    high: open.filter(task => task.priority === 'high').length,
    blocked: unfinished,
    recommendations: entries.filter(entry => !entry.blocked).sort((a, b) => b.score - a.score ||
      (a.task.due_date ?? '9999-99-99').localeCompare(b.task.due_date ?? '9999-99-99') ||
      a.task.created_at.localeCompare(b.task.created_at) || a.task.id.localeCompare(b.task.id)).slice(0, 3),
    bottlenecks: entries.filter(entry => entry.immediate > 0 || entry.downstream > 1).sort((a, b) => b.immediate - a.immediate || b.downstream - a.downstream),
    attention: entries.filter(entry => entry.days < 0 || (entry.days <= 3 && entry.task.priority === 'high')).sort((a, b) => a.days - b.days),
  }
}
