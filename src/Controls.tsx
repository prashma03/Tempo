import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

export function ToggleList({ legend, items, value, onChange }: {
  legend: string; items: { id: string; name: string }[]; value: string[]; onChange: (value: string[]) => void
}) {
  return <fieldset className="choices">
    <legend>{legend}</legend>
    {items.length ? items.map(item => <label key={item.id}>
      <input type="checkbox" checked={value.includes(item.id)} onChange={event => onChange(event.target.checked ? [...value, item.id] : value.filter(id => id !== item.id))} />
      {item.name}
    </label>) : <small>None available</small>}
  </fieldset>
}

export function Modal({ title, children, close, drawer = false, className = '' }: { title: string; children: ReactNode; close: () => void; drawer?: boolean; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    const trigger = document.activeElement
    element.showModal()
    element.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    return () => {
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])
  return <dialog ref={dialog} className={`${drawer ? 'drawer' : 'modal'} ${className}`} aria-label={title}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}>
    <header className="dialog-head"><h2>{title}</h2><button className="icon-button" aria-label="Close dialog" title="Close dialog (Escape)" onClick={close}><X size={20} /></button></header>
    {children}
  </dialog>
}
