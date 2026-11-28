import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { Activity, ArrowUpRight, Check, ClipboardList, Keyboard, LayoutGrid, Plus, Search } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Modal } from './Controls'
import type { Task } from './domain'
import { statusName } from './domain'

export function Mark({ className = '' }: { className?: string }) {
  return <svg className={`tempo-mark ${className}`} aria-hidden="true" viewBox="0 0 40 40">
    <rect x="1" y="1" width="38" height="38" rx="11" fill="currentColor" />
    <path d="M7 22h6l4-9 4.5 15 4.5-10 3 4h4" fill="none" stroke="#fff6e8" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

export function EmptyArt({ compact = false }: { compact?: boolean }) {
  return <svg className={compact ? 'empty-art compact-art' : 'empty-art'} viewBox="0 0 100 70" fill="none" aria-hidden="true">
    <path d="M15 52c14 8 55 9 72-1" stroke="#dfcec4" strokeDasharray="3 5" strokeLinecap="round" />
    <rect x="25" y="20" width="42" height="32" rx="5" transform="rotate(-9 25 20)" fill="#e9ded2" stroke="#cbb5a6" />
    <rect x="35" y="17" width="42" height="32" rx="5" transform="rotate(6 35 17)" fill="#fffaf3" stroke="#a87381" />
    <path d="M43 33h6l3-6 4 10 3-5h8M79 12v8m-4-4h8M22 33v6m-3-3h6" stroke="#702c41" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

export function BoardSkeleton() {
  return <section className="loading-workspace" role="status" aria-label="Loading workspace">
    <div className="loading-label"><Mark className="loading-mark" /> Loading workspace…</div>
    <div className="skeleton-columns" aria-hidden="true">{[0, 1, 2, 3].map(index => <div key={index}><i /><i /><i /></div>)}</div>
  </section>
}

export function Popup({ label, children, content, className = 'icon-button', align = 'end', disabled = false, triggerId }: {
  label: string; children: ReactNode; content: (close: () => void) => ReactNode; className?: string; align?: 'start' | 'end'; disabled?: boolean; triggerId?: string
}) {
  const id = useId()
  const buttonId = triggerId ?? `${id}-trigger`
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  function close() {
    document.getElementById(id)?.hidePopover()
    document.getElementById(buttonId)?.focus()
  }
  function toggle() {
    const element = panel.current
    const button = trigger.current
    if (!element || !button) return
    if (element.matches(':popover-open')) { close(); return }
    element.showPopover()
    const anchor = button.getBoundingClientRect()
    const box = element.getBoundingClientRect()
    const desired = align === 'start' ? anchor.left : anchor.right - box.width
    element.style.left = `${Math.max(8, Math.min(desired, window.innerWidth - box.width - 8))}px`
    element.style.top = `${anchor.bottom + box.height + 14 > window.innerHeight ? Math.max(8, anchor.top - box.height - 6) : anchor.bottom + 6}px`
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }
  useEffect(() => {
    const element = panel.current
    if (!element) return
    const sync = () => setOpen(element.matches(':popover-open'))
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && element.contains(event.target)) return
      if (element.matches(':popover-open')) element.hidePopover()
    }
    element.addEventListener('toggle', sync)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    return () => {
      element.removeEventListener('toggle', sync)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [])
  return <>
    <button id={buttonId} ref={trigger} className={className} type="button" aria-label={label} title={label} aria-controls={id} aria-expanded={open} disabled={disabled} onClick={toggle}>
      {children}<span className="tempo-tooltip" aria-hidden="true">{label}</span>
    </button>
    <div id={id} ref={panel} popover="auto" className="tempo-popup" aria-label={label}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); close(); return }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const buttons = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
        if (!buttons.length) return
        event.preventDefault()
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
          (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
        buttons[index].focus()
      }}>{content(close)}</div>
  </>
}

export type Command = { id: string; title: string; detail?: string; run: () => void; shortcut?: string }
export function CommandPalette({ commands, tasks, openTask, close }: { commands: Command[]; tasks: Task[]; openTask: (task: Task) => void; close: () => void }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const id = useId()
  const match = (value: string) => query.trim().toLowerCase().split(/\s+/).every(word => value.toLowerCase().includes(word))
  const results = [...commands.filter(item => match(`${item.title} ${item.detail ?? ''}`)),
    ...tasks.filter(task => match(`${task.title} ${task.description} ${statusName[task.status]}`)).map(task => ({ id: task.id, title: task.title, detail: statusName[task.status], run: () => openTask(task), shortcut: undefined }))].slice(0, 30)
  const current = Math.min(index, results.length - 1)
  const select = (command: Command) => { close(); command.run() }
  return <Modal title="Command palette" close={close}>
    <div className="command-content">
      <label className="command-search"><Search size={20} /><input data-initial-focus role="combobox" aria-label="Search commands and tasks" aria-autocomplete="list"
        aria-controls={id} aria-expanded={results.length > 0} aria-activedescendant={current < 0 ? undefined : `${id}-${current}`}
        placeholder="Search commands and tasks…" value={query} onChange={event => { setQuery(event.target.value); setIndex(0) }}
        onKeyDown={event => {
          if (!results.length) return
          if (event.key === 'Enter') { event.preventDefault(); select(results[current]); return }
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          const next = (current + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
          setIndex(next)
          document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' })
        }} /></label>
      <div id={id} role="listbox" aria-label="Command results" className="command-results">
        {results.map((item, i) => <div key={item.id} id={`${id}-${i}`} role="option" aria-selected={i === current}
          onMouseDown={event => event.preventDefault()} onClick={() => select(item)}><span>{item.title}<small>{item.detail}</small></span>{item.shortcut ? <kbd>{item.shortcut}</kbd> : <ArrowUpRight size={15} />}</div>)}
      </div>
      {!results.length && <p className="command-empty">No matching commands or tasks.</p>}
      <div className="command-footer"><kbd>↑</kbd><kbd>↓</kbd> Navigate <kbd>↵</kbd> Open <kbd>Esc</kbd> Close</div>
    </div>
  </Modal>
}

const steps = [
  { icon: LayoutGrid, title: 'Work in four stages', text: 'Use the board to move work from To Do to Done. Open any card to manage the details, comments, and prerequisites.' },
  { icon: Activity, title: 'Know what to do next', text: 'Project Pulse weighs priority, deadlines, and what each task unlocks. Open a recommendation to see where its score comes from.' },
  { icon: Keyboard, title: 'Find anything from the keyboard', text: 'Press Ctrl or Command + K to open the command palette. Press N outside a text field to create a task.' },
]
export function Walkthrough({ close, demo }: { close: () => void; demo?: () => void }) {
  const [index, setIndex] = useState(0)
  const step = steps[index]
  const Icon = step.icon
  return <Modal title="Welcome to Tempo" close={close}>
    <div className="walkthrough modal-body">
      <span className="walk-icon"><Icon size={24} /></span>
      <div className="walk-step">Step {index + 1} of {steps.length}</div>
      <h3>{step.title}</h3><p>{step.text}</p>
      <div className="walk-actions"><button className="text-button" onClick={close}>Skip tour</button>
        {index > 0 && <button className="secondary" onClick={() => setIndex(index - 1)}>Back</button>}
        {index < steps.length - 1 ? <button className="primary" onClick={() => setIndex(index + 1)}>Next</button> :
          <button className="primary" onClick={close}>Finish tour</button>}</div>
      {demo && <button className="secondary" onClick={() => { close(); demo() }}>Explore demo workspace</button>}
    </div>
  </Modal>
}

export type ToastMessage = { id: number; text: string; undo?: () => void; celebrate?: boolean }
export function Toast({ message, busy, dismiss }: { message: ToastMessage | null; busy: boolean; dismiss: () => void }) {
  return <div className="toast-region" aria-live="polite" aria-atomic="true">
    <AnimatePresence>{message && <motion.div key={message.id} className="tempo-toast"
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 7 }} transition={{ duration: 0.16 }}>
      <span className="toast-mark"><Check size={17} />{message.celebrate && <span className="completion-sparks" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map(index => <i key={index} style={{ '--spark': index } as CSSProperties} />)}</span>}</span>
      <span>{message.text}</span>{message.undo && <button className="text-button" disabled={busy} onClick={message.undo}>Undo</button>}
      <button className="toast-dismiss" aria-label="Dismiss notification" onClick={dismiss}>×</button>
    </motion.div>}</AnimatePresence>
  </div>
}

export function WorkspaceWelcome({ demo, create, tour, connected }: { demo: () => void; create: () => void; tour: () => void; connected: boolean }) {
  return <section className="workspace-welcome">
    <EmptyArt />
    <div><h2>{connected ? 'Make space for your next project' : 'Find your flow with Tempo.'}</h2>
      <p>{connected ? 'Start with your first task. Add it to any column below.' : 'Try an interactive software release board. The demo runs in this browser and needs no account or setup.'}</p>
      <div className="welcome-actions">{connected && <button className="primary" onClick={create}><Plus size={16} /> Create first task</button>}
        <button className={connected ? 'secondary' : 'primary'} onClick={demo}><ClipboardList size={16} /> Explore demo workspace</button>
        {!connected && <button className="secondary" onClick={tour}>Take the tour</button>}</div>
    </div>
  </section>
}
