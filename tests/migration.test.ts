import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const db = new PGlite()
const guestA = '00000000-0000-4000-8000-000000000001'
const guestB = '00000000-0000-4000-8000-000000000002'
async function guest(id: string) {
  await db.exec('reset role; set role authenticated;')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
}
async function task(title: string, members: string[] = [], labels: string[] = []) {
  const { rows } = await db.query<{ id: string }>(
    'select public.tempo_save_task(null, $1, $2, $3) as id',
    [{ title, description: '', status: 'todo', priority: 'normal', due_date: null }, members, labels],
  )
  return rows[0].id
}
beforeAll(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    insert into auth.users values ('${guestA}'), ('${guestB}');
  `)
  await db.exec(await readFile(new URL('../supabase/migrations/20261127000100_tempo.sql', import.meta.url), 'utf8'))
}, 30000)
afterAll(() => db.close())

describe('PostgreSQL migration with simulated Supabase roles', () => {
  it('isolates owned reads, deletes, updates and cross-owner links', async () => {
    await guest(guestA)
    const ownerTask = await task('Owner task')
    const { rows: [member] } = await db.query<{ id: string }>(
      'insert into public.team_members (user_id, name, color) values ($1, $2, $3) returning id', [guestA, 'Owner member', '#702c41'],
    )
    await guest(guestB)
    expect((await db.query('select * from public.tasks where id = $1', [ownerTask])).rows).toEqual([])
    expect((await db.query('delete from public.tasks where id = $1 returning id', [ownerTask])).rows).toEqual([])
    await expect(db.query("update public.tasks set title = 'Other' where id = $1", [ownerTask])).rejects.toThrow(/permission denied/)
    await expect(db.query("select public.tempo_save_task($1, '{\"title\":\"Changed\",\"description\":\"\",\"status\":\"todo\",\"priority\":\"normal\"}', '{}', '{}')", [ownerTask])).rejects.toThrow(/Task unavailable/)
    await expect(task('Forbidden assignment', [member.id])).rejects.toThrow(/foreign key/)
    const own = await task('Second guest task')
    await expect(db.query('select public.tempo_dependency($1, $2, true)', [own, ownerTask])).rejects.toThrow(/Task unavailable/)
    await expect(db.query('insert into public.comments (user_id, task_id, body) values ($1, $2, $3)', [guestB, ownerTask, 'Forbidden'])).rejects.toThrow(/foreign key/)
    await expect(db.query('insert into public.task_dependencies values ($1, $2, $3)', [guestB, own, ownerTask])).rejects.toThrow(/permission denied/)
    await expect(db.query('insert into public.task_activity (user_id, task_id, event_type) values ($1, $2, $3)', [guestB, own, 'created'])).rejects.toThrow(/permission denied/)
    await db.exec('reset role; set role anon;')
    await expect(db.query('select * from public.tasks')).rejects.toThrow(/permission denied/)
    await expect(db.query("select public.tempo_move_task($1, 'done', null)", [own])).rejects.toThrow(/permission denied/)
  })
  it('assigns and labels atomically, orders moves and audits real changes', async () => {
    await guest(guestA)
    const { rows: [member] } = await db.query<{ id: string }>(
      "insert into public.team_members (user_id, name, color) values ($1, 'Editor', '#456789') returning id", [guestA],
    )
    const { rows: [label] } = await db.query<{ id: string }>(
      "insert into public.labels (user_id, name, color) values ($1, 'Design', '#abcdef') returning id", [guestA],
    )
    await expect(db.query("insert into public.labels (user_id, name, color) values ($1, 'design', '#abcdef')", [guestA])).rejects.toThrow(/duplicate key/)
    const first = await task('First', [member.id], [label.id])
    const second = await task('Second')
    const third = await task('Third')
    await db.query("select public.tempo_move_task($1, 'todo', $2)", [third, second])
    const order = await db.query<{ id: string }>('select id from public.tasks where id in ($1,$2,$3) order by position,id', [first, second, third])
    expect(order.rows.map(row => row.id)).toEqual([first, third, second])
    await db.query("select public.tempo_move_task($1, 'todo', $2)", [third, second])
    await db.query("select public.tempo_move_task($1, 'in_progress', null)", [first])
    await db.query("select public.tempo_move_task($1, 'in_review', null)", [first])
    await db.query("select public.tempo_move_task($1, 'done', null)", [first])
    const events = (id: string) => db.query<{ event_type: string }>('select event_type from public.task_activity where task_id = $1 order by sequence', [id])
    expect((await events(third)).rows.map(row => row.event_type)).toEqual(['created', 'moved'])
    expect((await events(first)).rows.map(row => row.event_type)).toEqual(['created', 'assigned', 'labeled', 'moved', 'moved', 'moved'])
    await db.query("insert into public.comments (user_id, task_id, body) values ($1, $2, 'A comment')", [guestA, first])
    expect((await db.query<{ counts: Record<string, number> }>('select public.tempo_comment_counts() as counts')).rows[0].counts[first]).toBe(1)
    await db.query('delete from public.tasks where id = $1', [first])
    expect((await db.query('select * from public.comments where task_id = $1', [first])).rows).toEqual([])
    expect((await events(first)).rows.map(row => row.event_type)).toContain('deleted')
  })
  it('rejects cycles and removes prerequisite edges when a task is deleted', async () => {
    await guest(guestB)
    const first = await task('Prerequisite')
    const second = await task('Dependent')
    await db.query('select public.tempo_dependency($1, $2, true)', [second, first])
    await expect(db.query('select public.tempo_dependency($1, $2, true)', [second, first])).rejects.toThrow(/already linked/)
    await expect(db.query('select public.tempo_dependency($1, $2, true)', [first, second])).rejects.toThrow(/create a cycle/)
    await db.query('delete from public.tasks where id = $1', [first])
    expect((await db.query('select * from public.task_dependencies')).rows).toEqual([])
  })
})
