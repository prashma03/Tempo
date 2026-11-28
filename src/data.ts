import { createClient } from '@supabase/supabase-js'
import type { Session } from '@supabase/supabase-js'
import type { Board, Draft, Named, Status, Task } from './domain'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY
function configuredClient() {
  if (!url || !key) return null
  try { return createClient(url, key) } catch { return null }
}
export const client = configuredClient()
function database() {
  if (!client) throw new Error('Set a valid VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local and restart Tempo.')
  return client
}
function checked<T>({ data, error }: { data: T; error: { message: string } | null }) {
  if (error) throw new Error(error.message)
  return data
}
let sessionRequest: Promise<Session> | undefined
export function guestSession() {
  sessionRequest ??= (async () => {
    const auth = database().auth
    const stored = checked<{ session: Session | null }>(await auth.getSession())
    if (stored.session) return stored.session
    const signedIn = checked(await auth.signInAnonymously())
    if (!signedIn.session) throw new Error('Supabase did not return a guest session.')
    return signedIn.session
  })().finally(() => { sessionRequest = undefined })
  return sessionRequest
}
async function rows<T>(table: string, columns = '*'): Promise<T[]> {
  const result: T[] = []
  for (let start = 0; ; start += 500) {
    const page = checked(await database().from(table).select(columns).order('id', { ascending: true }).range(start, start + 499).returns<T[]>()) ?? []
    result.push(...page)
    if (page.length < 500) return result
  }
}
async function links<T>(table: string, key: string): Promise<T[]> {
  const result: T[] = []
  for (let start = 0; ; start += 500) {
    const page = checked(await database().from(table).select(`task_id,${key}`).order('task_id').order(key).range(start, start + 499).returns<T[]>()) ?? []
    result.push(...page)
    if (page.length < 500) return result
  }
}
export async function loadBoard(): Promise<Board> {
  const [tasks, members, labels, assignments, tags, dependencies, counts] = await Promise.all([
    rows<Task>('tasks'), rows<Named>('team_members'), rows<Named>('labels'),
    links<Board['assignments'][number]>('task_assignees', 'member_id'),
    links<Board['tags'][number]>('task_labels', 'label_id'),
    links<Board['dependencies'][number]>('task_dependencies', 'prerequisite_id'),
    database().rpc('tempo_comment_counts').then(result => checked(result) as Record<string, number>),
  ])
  return { tasks, members, labels, assignments, tags, dependencies, counts }
}
async function rpc(name: string, args: Record<string, unknown>) {
  return checked(await database().rpc(name, args))
}
export function saveTask(id: string | null, draft: Draft, members: string[], labels: string[]) {
  return rpc('tempo_save_task', { target: id, draft: { ...draft, title: draft.title.trim() }, members, labels })
}
export function moveTask(id: string, status: Status, before: string | null) {
  return rpc('tempo_move_task', { target: id, destination: status, before_task: before })
}
export function changeDependency(id: string, prerequisite: string, add: boolean) {
  return rpc('tempo_dependency', { target: id, prerequisite, add_edge: add })
}
export async function removeTask(id: string) {
  checked(await database().from('tasks').delete().eq('id', id))
}
type Collection = 'team_members' | 'labels'
export async function saveNamed(table: Collection, user: string, name: string, color: string, id?: string) {
  const data = { name: name.trim(), color }
  const query = database().from(table)
  checked(await (id ? query.update(data).eq('id', id) : query.insert({ ...data, user_id: user })))
}
export async function removeNamed(table: Collection, id: string) {
  checked(await database().from(table).delete().eq('id', id))
}
export async function addComment(user: string, task: string, body: string) {
  checked(await database().from('comments').insert({ user_id: user, task_id: task, body: body.trim() }))
}
export type Comment = { id: string; body: string; created_at: string }
export type Activity = { id: string; event_type: string; before_state: Record<string, unknown> | null; after_state: Record<string, unknown> | null; created_at: string }
export type WorkspaceActivity = Activity & { task_id: string }
export async function loadActivity(since: string, until: string): Promise<WorkspaceActivity[]> {
  const events: WorkspaceActivity[] = []
  for (let offset = 0; ; offset += 500) {
    const page = checked(await database().from('task_activity')
      .select('id,task_id,event_type,before_state,after_state,created_at')
      .gte('created_at', since).lt('created_at', until).order('sequence', { ascending: false })
      .range(offset, offset + 499).returns<WorkspaceActivity[]>()) ?? []
    events.push(...page)
    if (page.length < 500) return events
  }
}
export async function loadDetails(task: string) {
  const [comments, activity] = await Promise.all([
    database().from('comments').select('id,body,created_at').eq('task_id', task).order('created_at').order('id').returns<Comment[]>(),
    database().from('task_activity').select('id,event_type,before_state,after_state,created_at').eq('task_id', task).order('sequence', { ascending: false }).returns<Activity[]>(),
  ])
  return { comments: checked(comments) ?? [], activity: checked(activity) ?? [] }
}

export const liveData = { loadBoard, saveTask, moveTask, changeDependency, removeTask, saveNamed, removeNamed, addComment, loadDetails, loadActivity }
export type WorkspaceData = typeof liveData
