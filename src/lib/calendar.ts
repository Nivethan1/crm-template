import { db } from './db'
import { isoToLocal, localToIso, daysBetween, addDaysStr } from './dates'
import type { CalEvent } from './types'

export { clock } from './dates'

/** Local 'HH:mm' of an event start in the owner's time zone. */
export function eventClock(e: Pick<CalEvent, 'starts_at' | 'all_day'>): string | undefined {
  return e.all_day ? undefined : isoToLocal(e.starts_at).slice(11, 16)
}

/** Move an event to another day, keeping its time of day (and its length). */
export function moveEventToDay(e: Pick<CalEvent, 'starts_at' | 'ends_at'>, day: string): { starts_at: string; ends_at: string | null } {
  const start = isoToLocal(e.starts_at)
  const shift = daysBetween(start.slice(0, 10), day)
  const moveIso = (iso: string) => {
    const local = isoToLocal(iso)
    return localToIso(`${addDaysStr(local.slice(0, 10), shift)}T${local.slice(11, 16)}`)
  }
  return { starts_at: moveIso(e.starts_at), ends_at: e.ends_at ? moveIso(e.ends_at) : null }
}

/** Keep the task created with a meeting in step with it: same date, time and title; cancelled if the meeting is deleted. */
export async function syncLinkedTask(e: Pick<CalEvent, 'id' | 'title' | 'starts_at' | 'all_day'>, deleted = false) {
  const linked = (await db.list('tasks')).filter((t) => t.dedupe_key === `event:${e.id}` && t.status === 'open')
  const local = isoToLocal(e.starts_at)
  for (const t of linked) {
    await db.update('tasks', t.id, deleted ? { status: 'cancelled' } : { due_date: local.slice(0, 10), due_time: e.all_day ? null : local.slice(11, 16), title: e.title })
  }
  return linked.length
}
