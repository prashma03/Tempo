import { localDay } from './domain'
import type { WorkspaceActivity } from './data'

const days = 14
export function historyWindow(now = new Date()) {
  const at = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
  return { since: at(1 - days).toISOString(), until: at(1).toISOString(),
    dates: Array.from({ length: days }, (_, i) => localDay(at(i + 1 - days))) }
}

export function momentum(events: WorkspaceActivity[], dates: string[]) {
  const points = dates.map(date => ({ date, completed: 0, reopened: 0 }))
  const byDay = new Map(points.map(point => [point.date, point]))
  const seen = new Set<string>()
  for (const event of events) {
    if (event.event_type !== 'moved' || seen.has(event.id)) continue
    seen.add(event.id)
    const before = event.before_state?.status
    const after = event.after_state?.status
    if (!before || !after || before === after) continue
    const day = byDay.get(localDay(new Date(event.created_at)))
    if (!day) continue
    if (after === 'done') day.completed++
    if (before === 'done') day.reopened++
  }
  const completed = points.reduce((total, point) => total + point.completed, 0)
  const reopened = points.reduce((total, point) => total + point.reopened, 0)
  const maximum = Math.max(0, ...points.flatMap(point => [point.completed, point.reopened]))
  return { points, completed, reopened, maximum }
}
