import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { Draft, Task } from '../src/domain'

async function apiFixture(page: Page, options: { blocked?: boolean; unavailable?: boolean } = {}) {
  const tasks: Task[] = []
  const user = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', is_anonymous: true }
  const now = Math.floor(Date.now() / 1000)
  const token = Buffer.from(JSON.stringify({ sub: user.id, exp: now + 3600, iat: now })).toString('base64url')
  let failNextMove = false
  let failedLoad = false
  await page.route('https://tempo-fixture.example/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status, headers: { 'access-control-allow-origin': '*' } })
    if (url.pathname === '/auth/v1/signup') {
      return json({ user, access_token: `eyJhbGciOiJIUzI1NiJ9.${token}.fixture`, refresh_token: 'fixture', expires_in: 3600, token_type: 'bearer' })
    }
    const endpoint = url.pathname.split('/').at(-1)
    if (endpoint === 'tasks' && request.method() === 'GET') {
      if (options.unavailable && !failedLoad) {
        failedLoad = true
        return json({ message: 'Fixture could not load tasks' }, 400)
      }
      return json(tasks)
    }
    if (endpoint === 'tasks' && request.method() === 'DELETE') {
      const id = url.searchParams.get('id')?.slice(3)
      tasks.splice(tasks.findIndex(task => task.id === id), 1)
      return route.fulfill({ status: 204 })
    }
    if (endpoint === 'tempo_save_task') {
      const { target, draft } = request.postDataJSON() as { target: string | null; draft: Draft }
      if (target) Object.assign(tasks.find(task => task.id === target)!, draft)
      else tasks.push({ ...draft, id: crypto.randomUUID(), created_at: new Date().toISOString(), position: (tasks.length + 1) * 1024 })
      return json(target ?? tasks.at(-1)?.id)
    }
    if (endpoint === 'tempo_move_task') {
      if (failNextMove) {
        failNextMove = false
        return json({ message: 'Fixture move failed' }, 400)
      }
      const { target, destination } = request.postDataJSON() as { target: string; destination: Task['status'] }
      tasks.find(task => task.id === target)!.status = destination
      return json(null)
    }
    if (endpoint === 'task_dependencies' && options.blocked && tasks.length > 1) return json([{ task_id: tasks[1].id, prerequisite_id: tasks[0].id }])
    return json(endpoint === 'tempo_comment_counts' ? {} : [])
  })
  return { failNextMove: () => { failNextMove = true } }
}

async function createTask(page: Page, title: string) {
  await page.getByRole('button', { name: 'New task' }).click()
  await page.getByLabel('Title', { exact: true }).fill(title)
  await page.getByRole('button', { name: 'Create task' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('creates, restores, filters, moves with the status field and deletes', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  await apiFixture(page)
  await page.goto('/')
  await expect(page.getByText('Start with your first task.')).toBeVisible()
  await createTask(page, 'Write release notes')
  await page.reload()
  await expect(page.getByRole('region', { name: 'To Do' }).getByRole('button', { name: 'Write release notes', exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('desktop-board.png') })
  await page.getByRole('searchbox').fill('missing')
  await expect(page.getByText('No tasks match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('button', { name: 'Write release notes', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('in_review')
  await page.getByRole('button', { name: 'Save task' }).click()
  const item = page.getByRole('region', { name: 'In Review' }).getByRole('button', { name: 'Write release notes', exact: true })
  await expect(item).toBeVisible()
  await item.click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm deletion' }).click()
  await expect(item).toHaveCount(0)
  expect(errors).toEqual([])
})

test('rolls back a rejected drag and retries it', async ({ page }) => {
  const fixture = await apiFixture(page)
  await page.goto('/')
  await createTask(page, 'Move me')
  fixture.failNextMove()
  const grip = page.getByRole('button', { name: 'Drag Move me' })
  const target = page.getByRole('region', { name: 'In Progress' })
  const start = (await grip.boundingBox())!
  const end = (await target.boundingBox())!
  await page.mouse.move(start.x + 10, start.y + 10)
  await page.mouse.down()
  await page.mouse.move(end.x + 70, end.y + 120, { steps: 12 })
  await page.mouse.up()
  await expect(page.getByRole('alert')).toContainText('Fixture move failed')
  await expect(page.getByRole('region', { name: 'To Do' }).getByRole('button', { name: 'Move me', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(target.getByRole('button', { name: 'Move me', exact: true })).toBeVisible()
})

test('recovers initial load and keeps controls within the mobile viewport', async ({ page }, info) => {
  await apiFixture(page, { unavailable: true })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Fixture could not load tasks')
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByRole('button', { name: 'New task' })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('button', { name: 'New task' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.screenshot({ path: info.outputPath('mobile-drawer.png') })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'New task' })).toBeFocused()
})

test('asks before completing a blocked task and updates Pulse', async ({ page }) => {
  await apiFixture(page, { blocked: true })
  await page.goto('/')
  await createTask(page, 'Prerequisite')
  await createTask(page, 'Dependent')
  await page.getByRole('button', { name: 'Pulse', exact: true }).click()
  await expect(page.getByText('1 directly unblocked · 1 unfinished downstream')).toBeVisible()
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await page.getByRole('button', { name: 'Dependent', exact: true }).click()
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('done')
  await page.getByRole('button', { name: 'Save task' }).click()
  await expect(page.getByRole('dialog', { name: 'Complete blocked task?' })).toBeVisible()
  await page.getByRole('button', { name: 'Move to Done' }).click()
  await expect(page.getByRole('region', { name: 'Done' }).getByRole('button', { name: 'Dependent', exact: true })).toBeVisible()
})
