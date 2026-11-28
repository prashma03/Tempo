import { describe, expect, it } from 'vitest'
import { daysUntil, dependencyError, dueLabel, emptyBoard, emptyFilters, filterTasks, localDay, pulse, statusName, statuses, validateTask } from '../src/domain'
import type { Edge, Task } from '../src/domain'

const today = '2026-11-27'
const make = (id: string, extra: Partial<Task> = {}): Task => ({
  id, title: id, description: '', status: 'todo', priority: 'normal', due_date: null,
  position: 1024, created_at: '2026-11-26T12:00:00Z', ...extra,
})
const edge = (from: string, to: string): Edge => ({ task_id: to, prerequisite_id: from })

describe('board rules', () => {
  it('validates titles and descriptions and maps all four statuses', () => {
    expect(validateTask(make(' '))).toMatch(/title/)
    expect(validateTask(make('a'.repeat(161)))).toMatch(/title/)
    expect(validateTask(make('valid', { description: 'x'.repeat(10001) }))).toMatch(/description/)
    expect(validateTask(make('valid'))).toBe('')
    expect(statuses.map(status => statusName[status])).toEqual(['To Do', 'In Progress', 'In Review', 'Done'])
  })
  it('compares local calendar days across daylight-saving boundaries', () => {
    expect(localDay(new Date(2026, 10, 1, 23, 59))).toBe('2026-11-01')
    expect(daysUntil('2026-11-02', '2026-11-01')).toBe(1)
    expect(dueLabel(make('a', { due_date: '2026-11-26' }), today)).toBe('Overdue')
    expect(dueLabel(make('a', { due_date: today }), today)).toBe('Due today')
    expect(dueLabel(make('a', { due_date: '2026-11-30' }), today)).toBe('Due soon')
    expect(dueLabel(make('a', { due_date: '2026-12-01' }), today)).toBe('2026-12-01')
    expect(dueLabel(make('a', { status: 'done', due_date: '2026-11-26' }), today)).toBe('2026-11-26')
  })
  it('combines filter dimensions and supports unassigned tasks', () => {
    const board = {
      ...emptyBoard, tasks: [make('a', { title: 'Review copy', priority: 'high' }), make('b', { title: 'Review design', priority: 'high' }), make('c')],
      assignments: [{ task_id: 'b', member_id: 'member' }],
      tags: [{ task_id: 'b', label_id: 'tag' }, { task_id: 'a', label_id: 'tag' }],
    }
    const filters = { ...emptyFilters, search: ' REVIEW ', priority: 'high', labels: ['tag'], members: ['unassigned'] }
    expect(filterTasks(board, filters).map(task => task.id)).toEqual(['a'])
    expect(filterTasks(board, { ...filters, members: ['unassigned', 'member'] }).map(task => task.id)).toEqual(['a', 'b'])
    expect(board.tasks).toHaveLength(3)
  })
})

describe('dependency graph and Pulse', () => {
  const tasks = [make('a', { priority: 'high', due_date: today }), make('b'), make('c'), make('d')]
  const diamond = [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')]
  it('rejects duplicate, self and cycle-closing edges', () => {
    expect(dependencyError(diamond, 'a', 'a')).toMatch(/itself/)
    expect(dependencyError(diamond, 'b', 'a')).toMatch(/already/)
    expect(dependencyError(diamond, 'a', 'd')).toMatch(/cycle/)
    expect(dependencyError(diamond, 'c', 'b')).toBe('')
  })
  it('deduplicates a diamond and excludes blocked tasks from ranking', () => {
    const result = pulse(tasks, diamond, today)
    expect([...result.blocked.keys()]).toEqual(['b', 'c', 'd'])
    expect(result.recommendations).toHaveLength(1)
    expect(result.recommendations[0]).toMatchObject({ task: { id: 'a' }, immediate: 2, downstream: 3, score: 76 })
  })
  it('handles completion, reopening, deleted nodes and malformed cycles', () => {
    expect(pulse(tasks.map(task => task.id === 'a' ? { ...task, status: 'done' } : task), diamond, today).blocked.has('b')).toBe(false)
    expect(pulse(tasks, diamond, today).blocked.has('b')).toBe(true)
    expect(pulse(tasks.slice(1), diamond, today).blocked.has('b')).toBe(false)
    expect(pulse(tasks, [...diamond, edge('d', 'a')], today).recommendations).toEqual([])
    expect(pulse([], [], today).percent).toBe(0)
  })
  it('breaks ties by due date, creation time, then id and skips completed work', () => {
    const candidates = [
      make('z'), make('d', { due_date: '2026-12-20' }), make('b', { due_date: '2026-12-20' }),
      make('a', { due_date: '2026-12-20', created_at: '2026-11-27T12:00:00Z' }),
      make('done', { status: 'done', due_date: '2026-11-01', priority: 'high' }),
    ]
    const result = pulse(candidates, [], today)
    expect(result.recommendations.map(entry => entry.task.id)).toEqual(['b', 'd', 'a'])
    expect(result.overdue).toBe(0)
    expect(result.percent).toBe(20)
  })
})
