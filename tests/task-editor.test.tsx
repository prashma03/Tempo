// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TaskEditor } from '../src/TaskEditor'
import { emptyBoard } from '../src/domain'
import type { Mutate } from '../src/domain'
import { saveTask } from '../src/data'

vi.mock('../src/data', () => ({
  saveTask: vi.fn().mockResolvedValue('created'),
  loadDetails: vi.fn().mockResolvedValue({ comments: [], activity: [] }),
}))
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('task creation drawer', () => {
  const mutate: Mutate = async operation => { await operation() }
  it('rejects whitespace-only titles', () => {
    render(<TaskEditor status="todo" board={emptyBoard} user="guest" busy={false} blocked={false} mutate={mutate} close={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
    expect(screen.getByRole('alert').textContent).toMatch(/title/)
    expect(saveTask).not.toHaveBeenCalled()
  })
  it('saves a trimmed task with the column status and selected labels', async () => {
    const close = vi.fn()
    const board = { ...emptyBoard, labels: [{ id: 'design', name: 'Design', color: '#702c41' }] }
    render(<TaskEditor status="in_review" board={board} user="guest" busy={false} blocked={false} mutate={mutate} close={close} />)
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: ' Review design ' } })
    fireEvent.click(screen.getByLabelText('Design'))
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(saveTask).toHaveBeenCalledWith(null, expect.objectContaining({ title: 'Review design', status: 'in_review' }), [], ['design'])
  })
})
