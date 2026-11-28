import { describe, expect, it } from 'vitest'
import type { WorkspaceActivity } from '../src/data'
import { historyWindow, momentum } from '../src/momentum'

const now = new Date(2026, 10, 2, 14)
const window = historyWindow(now)
const transition = (id: string, before: string, after: string, event_type = 'moved', date = now): WorkspaceActivity => ({
  id, task_id: 'example', event_type, before_state: { status: before }, after_state: { status: after }, created_at: date.toISOString(),
})

describe('workspace momentum', () => {
  it('buckets real status changes by local calendar day and deduplicates events', () => {
    const complete = transition('one', 'in_review', 'done')
    const trend = momentum([
      complete, complete, transition('two', 'done', 'todo'),
      transition('three', 'in_progress', 'in_progress'), transition('four', 'todo', 'done', 'created'),
      transition('five', 'todo', 'done', 'moved', new Date(2026, 9, 1)),
    ], window.dates)
    expect(window.dates).toHaveLength(14)
    expect(trend.points.at(-1)).toEqual({ date: '2026-11-02', completed: 1, reopened: 1 })
    expect(trend).toMatchObject({ maximum: 1, completed: 1, reopened: 1 })
  })
  it('keeps empty and uninformative activity at zero', () => {
    expect(momentum([], window.dates)).toMatchObject({ maximum: 0, completed: 0, reopened: 0 })
  })
})
