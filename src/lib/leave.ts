import { useEffect, useRef } from 'react'

// Unsaved-changes guard. A form calls useLeaveGuard(dirty); the sidebar links ask confirmLeave() before
// switching pages, and closing or reloading the tab shows the browser's own warning.
const dirty = new Set<symbol>()

export function confirmLeave(): boolean {
  if (!dirty.size) return true
  if (!confirm('You have unsaved changes. Leave this page without saving them?')) return false
  dirty.clear()
  return true
}

export function useLeaveGuard(isDirty: boolean) {
  const id = useRef(Symbol('form'))
  useEffect(() => {
    const k = id.current
    if (!isDirty) { dirty.delete(k); return }
    dirty.add(k)
    const h = (e: BeforeUnloadEvent) => { e.preventDefault() }
    addEventListener('beforeunload', h)
    return () => { dirty.delete(k); removeEventListener('beforeunload', h) }
  }, [isDirty])
}
