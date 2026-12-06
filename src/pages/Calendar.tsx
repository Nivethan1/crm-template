import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval, format, addMonths, addWeeks, isSameMonth } from 'date-fns'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Badge, Button, Card, Modal, PageHeader, Tabs, cn } from '@/components/ui'
import { EventForm } from '@/components/forms'
import { useRows, useLookup, useMut } from '@/lib/hooks'
import { today, dayOf, fmtDay, TZ, localToIso, addDaysStr } from '@/lib/dates'
import { download } from '@/lib/spreadsheet'
import type { CalEvent, Task } from '@/lib/types'
import { invoiceStatus, balance, periodAmount, FREQ_MONTHS, billingDay, addBillingMonths } from '@/lib/finance'
import { formatMoney } from '@/lib/money'
import { clock, eventClock, moveEventToDay, syncLinkedTask } from '@/lib/calendar'

interface Item { key: string; day: string; hhmm?: string; title: string; kind: string; color: string; event?: CalEvent; task?: Task; href?: string; money?: boolean; overdue?: boolean }

function icsEscape(s: string) { return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n') }
function icsDate(iso: string) { return iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '') }

const LIVE_PROJECT = ['Published', 'Maintenance']
const DEMO_LIVE = ['ready', 'sent', 'feedback']
const ICS_HISTORY_DAYS = 90
const COLOR: Record<string, string> = {
  blue: 'bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200', red: 'bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200',
  amber: 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200', violet: 'bg-violet-50 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
  green: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200', gray: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
}
type Prefs = { view: string; showTasks: boolean; monday: boolean }
const narrow = () => typeof window !== 'undefined' && window.innerWidth < 640

export default function CalendarPage() {
  const { rows: events } = useRows('events')
  const { rows: tasks } = useRows('tasks')
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const { rows: domains } = useRows('domains')
  const { rows: projects } = useRows('projects')
  const { rows: demos } = useRows('demos')
  const { rows: services } = useRows('client_services')
  const nav = useNavigate()
  const m = useMut()
  const { nameOf } = useLookup()
  // View, Tasks checkbox and week start are remembered; phones start on the agenda.
  const [prefs, setPrefs] = useState<Prefs>(() => {
    const d: Prefs = { view: narrow() ? 'agenda' : 'month', showTasks: true, monday: false }
    try { return { ...d, ...JSON.parse(localStorage.getItem('wcrm:calendar') ?? '{}') } } catch { return d }
  })
  useEffect(() => { localStorage.setItem('wcrm:calendar', JSON.stringify(prefs)) }, [prefs])
  const { view, showTasks, monday } = prefs
  const setPref = (p: Partial<Prefs>) => setPrefs((x) => ({ ...x, ...p }))
  const [cursor, setCursor] = useState(() => new Date(today() + 'T12:00:00'))
  const [edit, setEdit] = useState<CalEvent | null | { new: string }>(null)
  const [taskOpen, setTaskOpen] = useState<Task | null>(null)
  // Opened from elsewhere (e.g. the dashboard) with ?event=<id>: show that meeting.
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const id = params.get('event'), e = id && events.find((x) => x.id === id)
    if (e) { setEdit(e); setCursor(new Date(dayOf(e.starts_at) + 'T12:00:00')); setParams({}, { replace: true }) }
  }, [params, events])
  const [dragOver, setDragOver] = useState<string | null>(null)
  const t0 = today()
  const open = (i: Item) => { if (i.event) setEdit(i.event); else if (i.task) setTaskOpen(i.task); else if (i.href) nav(i.href) }
  const taskHref = (t: Task) => t.client_id ? `/clients?id=${t.client_id}` : t.lead_id ? `/leads?id=${t.lead_id}` : '/outreach?tab=tasks'

  const items = useMemo(() => {
    const eventIds = new Set(events.map((e) => e.id))
    const out: Item[] = events.map((e) => {
      const who = nameOf(e.lead_id, e.client_id)
      return { key: 'e' + e.id, day: dayOf(e.starts_at), hhmm: eventClock(e), title: e.title + (who && !e.title.includes(who) ? ` — ${who}` : ''), kind: e.type, color: 'blue', event: e }
    })
    // A meeting's own task is shown as the meeting, not twice.
    if (showTasks) out.push(...tasks.filter((t) => t.status === 'open' && t.due_date && !(t.dedupe_key?.startsWith('event:') && eventIds.has(t.dedupe_key.slice(6)))).map((t) => {
      const overdue = t.due_date! < t0
      return { key: 't' + t.id, day: t.due_date!, hhmm: t.due_time ?? undefined, title: t.title, kind: t.type, color: overdue ? 'red' : 'gray', task: t, overdue }
    }))
    out.push(...invoices.filter((i) => i.due_date && ['sent', 'partially_paid', 'overdue'].includes(invoiceStatus(i, payments))).map((i) => {
      const late = invoiceStatus(i, payments) === 'overdue'
      return { key: 'i' + i.id, day: i.due_date!, title: `${late ? 'OVERDUE' : 'Payment due'}: ${i.number} — ${i.recipient?.business_name ?? ''} (${formatMoney(balance(i, payments))})`, kind: late ? 'Overdue invoice' : 'Payment due', color: late ? 'red' : 'amber', href: `/finances?tab=invoices&id=${i.id}`, money: true, overdue: late }
    }))
    // Upcoming monthly-plan billing dates (the next few periods)
    for (const sv of services.filter((x) => x.status === 'active' && x.next_billing_date)) {
      let d = sv.next_billing_date!
      const day = billingDay(sv)
      for (let k = 0; k < 4 && d <= addDaysStr(t0, 120); k++, d = addBillingMonths(d, FREQ_MONTHS[sv.billing_frequency], day)) {
        out.push({ key: `b${sv.id}:${d}`, day: d, title: `Bill: ${nameOf(null, sv.client_id)} — ${sv.name} (${formatMoney(periodAmount(sv))})`, kind: 'Billing date', color: 'green', href: `/clients?id=${sv.client_id}&tab=services`, money: true })
      }
    }
    out.push(...domains.filter((d) => d.renewal_date).map((d) => ({ key: 'd' + d.id, day: d.renewal_date!, title: `Domain renewal: ${d.domain}`, kind: 'Domain renewal', color: 'red', href: `/clients?id=${d.client_id}&tab=services` })))
    out.push(...projects.filter((p) => p.deadline && !LIVE_PROJECT.includes(p.stage)).map((p) => ({ key: 'p' + p.id, day: p.deadline!, title: `Deadline: ${p.title}`, kind: 'Project deadline', color: 'violet', href: `/clients?id=${p.client_id}&tab=project` })))
    out.push(...demos.filter((d) => DEMO_LIVE.includes(d.status) && d.expires_on).map((d) => ({ key: 'm' + d.id, day: d.expires_on!, title: `Demo expires: ${nameOf(d.lead_id)}`, kind: 'Demo', color: 'amber', href: `/leads?id=${d.lead_id}&tab=demo` })))
    // Sort by day, then all-day items, then by 24-hour time (so 9 AM comes before 10 AM).
    return out.sort((a, b) => (a.day + (a.hhmm ?? '') < b.day + (b.hhmm ?? '') ? -1 : a.day + (a.hhmm ?? '') > b.day + (b.hhmm ?? '') ? 1 : 0))
  }, [events, tasks, invoices, payments, domains, projects, demos, services, showTasks, nameOf, t0])
  const byDay = useMemo(() => { const mp = new Map<string, Item[]>(); for (const i of items) mp.set(i.day, [...(mp.get(i.day) ?? []), i]); return mp }, [items])

  const wk = { weekStartsOn: (monday ? 1 : 0) as 0 | 1 }
  const days = view === 'month'
    ? eachDayOfInterval({ start: startOfWeek(startOfMonth(cursor), wk), end: endOfWeek(endOfMonth(cursor), wk) })
    : eachDayOfInterval({ start: startOfWeek(cursor, wk), end: endOfWeek(cursor, wk) })
  const dayNames = monday ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const move = (n: number) => setCursor(view === 'month' ? addMonths(cursor, n) : addWeeks(cursor, n))

  // Drag an event or task onto another day to reschedule it.
  const dropOn = async (day: string, key: string) => {
    setDragOver(null)
    const it = items.find((x) => x.key === key)
    if (!it || it.day === day) return
    if (it.event) {
      const patch = moveEventToDay(it.event, day)
      await m.update('events', it.event.id, patch, `Moved to ${fmtDay(day)}`)
      if (await syncLinkedTask({ ...it.event, ...patch })) await m.invalidate('tasks')
    } else if (it.task) await m.update('tasks', it.task.id, { due_date: day }, `Moved to ${fmtDay(day)}`)
  }
  const setTask = async (t: Task, patch: Partial<Task>, msg: string) => { await m.update('tasks', t.id, patch, msg); setTaskOpen(null) }

  const exportIcs = () => {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CRM Template//EN', 'CALSCALE:GREGORIAN', `X-WR-TIMEZONE:${TZ}`]
    const since = addDaysStr(t0, -ICS_HISTORY_DAYS)
    for (const e of events.filter((x) => dayOf(x.starts_at) >= since)) {
      lines.push('BEGIN:VEVENT', `UID:${e.id}@crm-template`, `DTSTAMP:${icsDate(new Date().toISOString())}`)
      if (e.all_day) { const d = dayOf(e.starts_at).replace(/-/g, ''); lines.push(`DTSTART;VALUE=DATE:${d}`) }
      else { lines.push(`DTSTART:${icsDate(e.starts_at)}`, `DTEND:${icsDate(e.ends_at ?? new Date(new Date(e.starts_at).getTime() + 3600000).toISOString())}`) }
      const who = nameOf(e.lead_id, e.client_id)
      lines.push(`SUMMARY:${icsEscape(e.title + (who && !e.title.includes(who) ? ` — ${who}` : ''))}`, `CATEGORIES:${icsEscape(e.type)}`)
      const desc = [who && `With: ${who}`, e.notes].filter(Boolean).join('\n')
      if (desc) lines.push(`DESCRIPTION:${icsEscape(desc)}`)
      if (e.location) lines.push(`LOCATION:${icsEscape(e.location)}`)
      lines.push('END:VEVENT')
    }
    for (const i of items.filter((x) => x.money && x.day >= since)) {
      lines.push('BEGIN:VEVENT', `UID:${i.key}@crm-template`, `DTSTAMP:${icsDate(new Date().toISOString())}`, `DTSTART;VALUE=DATE:${i.day.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDaysStr(i.day, 1).replace(/-/g, '')}`, `SUMMARY:${icsEscape(i.title)}`, `CATEGORIES:${icsEscape(i.kind)}`, 'END:VEVENT')
    }
    lines.push('END:VCALENDAR')
    download(new Blob([lines.join('\r\n')], { type: 'text/calendar' }), 'crm-calendar.ics')
  }

  const overdue = items.filter((i) => i.day < t0 && i.overdue)
  const agenda = items.filter((i) => i.day >= t0).slice(0, 80)
  const row = (i: Item, dateFmt = 'EEE, MMM d') => (
    <li key={i.key} className="flex items-center gap-3 py-2 text-sm">
      <span className={cn('w-28 shrink-0 text-xs', i.overdue ? 'text-red-600' : 'text-zinc-500')}>{fmtDay(i.day, dateFmt)}</span>
      <span className="w-16 shrink-0 text-xs">{clock(i.hhmm)}</span>
      <button className={cn('flex-1 truncate text-left hover:underline', i.overdue && 'text-red-700 dark:text-red-400')} onClick={() => open(i)}>{i.title}</button>
      <Badge color={i.color as any}>{i.kind}</Badge>
    </li>
  )
  return (
    <div>
      <PageHeader title="Calendar" sub={`Time zone: ${TZ}`}>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-zinc-900" checked={showTasks} onChange={(e) => setPref({ showTasks: e.target.checked })} />Tasks</label>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-zinc-900" checked={monday} onChange={(e) => setPref({ monday: e.target.checked })} />Week starts Monday</label>
        <Button variant="outline" onClick={exportIcs}>Export .ics</Button>
        <Button onClick={() => setEdit({ new: t0 })}>New event</Button>
      </PageHeader>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs value={view} onChange={(v) => setPref({ view: v })} tabs={[{ key: 'month', label: 'Month' }, { key: 'week', label: 'Week' }, { key: 'agenda', label: 'Agenda' }]} />
        {view !== 'agenda' && <div className="ml-auto flex items-center gap-1"><Button variant="ghost" size="icon" onClick={() => move(-1)} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></Button><span className="w-40 text-center text-sm font-medium">{view === 'month' ? format(cursor, 'MMMM yyyy') : `Week of ${format(startOfWeek(cursor, wk), 'MMM d')}`}</span><Button variant="ghost" size="icon" onClick={() => move(1)} aria-label="Next"><ChevronRight className="h-4 w-4" /></Button><Button variant="outline" size="sm" onClick={() => setCursor(new Date(t0 + 'T12:00:00'))}>Today</Button></div>}
      </div>
      {view === 'agenda' ? (
        <div className="space-y-3">
          {overdue.length > 0 && <Card title={<span className="text-red-700 dark:text-red-400">Overdue ({overdue.length})</span>}><ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{overdue.map((i) => row(i, 'MMM d'))}</ul></Card>}
          <Card title="Coming up">{agenda.length === 0 ? <p className="text-sm text-zinc-500">Nothing upcoming.</p> : <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{agenda.map((i) => row(i))}</ul>}</Card>
        </div>
      ) : (
        <div className="grid grid-cols-7 overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          {dayNames.map((d) => <div key={d} className="border-b border-zinc-200 px-2 py-1.5 text-[11px] font-medium uppercase text-zinc-500 dark:border-zinc-800">{d}</div>)}
          {days.map((d) => {
            const key = format(d, 'yyyy-MM-dd')
            const its = byDay.get(key) ?? []
            return (
              <div key={key} title="Click an empty spot to add an event"
                onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.empty) setEdit({ new: key }) }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(key) }} onDragLeave={() => setDragOver((x) => (x === key ? null : x))}
                onDrop={(e) => { e.preventDefault(); dropOn(key, e.dataTransfer.getData('text/plain')) }}
                className={cn('cursor-pointer border-b border-r border-zinc-100 p-1 dark:border-zinc-800', view === 'month' ? 'min-h-24' : 'min-h-72', view === 'month' && !isSameMonth(d, cursor) && 'bg-zinc-50 text-zinc-400 dark:bg-zinc-950', dragOver === key && 'bg-blue-50 ring-2 ring-inset ring-blue-300 dark:bg-blue-950')}>
                <div data-empty="1" className={cn('mb-1 flex h-5 w-5 items-center justify-center rounded-full text-xs', key === t0 && 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900')}>{format(d, 'd')}</div>
                <div data-empty="1" className="space-y-0.5">
                  {its.slice(0, view === 'month' ? 4 : 30).map((i) => (
                    <button key={i.key} onClick={() => open(i)} title={i.title} draggable={!!(i.event || i.task)} onDragStart={(e) => e.dataTransfer.setData('text/plain', i.key)}
                      className={cn('block w-full truncate rounded px-1 py-0.5 text-left text-[11px]', COLOR[i.color] ?? COLOR.gray, (i.event || i.task) && 'cursor-grab')}>
                      {i.hhmm && <span className="mr-1 opacity-70">{clock(i.hhmm)}</span>}{i.title}
                    </button>
                  ))}
                  {its.length > 4 && view === 'month' && <button className="px-1 text-[10px] text-zinc-500 hover:underline" onClick={() => { setCursor(d); setPref({ view: 'week' }) }}>+{its.length - 4} more</button>}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <p className="mt-3 text-[11px] text-zinc-500">Click an item to open it, click an empty spot to add an event, drag an event or task to another day to move it. Red = overdue, amber = payment due, green = monthly plan billing date. “Export .ics” includes your events (last {ICS_HISTORY_DAYS} days onward) plus payment and billing dates (Google Calendar sync is not connected).</p>
      {edit && <EventForm open event={'new' in edit ? null : edit} defaults={'new' in edit ? { starts_at: localToIso(`${edit.new}T10:00`) } : undefined} onClose={() => setEdit(null)} />}
      {taskOpen && (
        <Modal open onClose={() => setTaskOpen(null)} title={taskOpen.title}
          footer={<>
            <Button variant="ghost" className="mr-auto" onClick={() => { setTaskOpen(null); nav(taskHref(taskOpen)) }}>{taskOpen.client_id ? 'Open client' : taskOpen.lead_id ? 'Open lead' : 'Open tasks'}</Button>
            <Button variant="outline" onClick={() => setTask(taskOpen, { due_date: addDaysStr(t0, 1) }, 'Moved to tomorrow')}>Move to tomorrow</Button>
            <Button onClick={() => setTask(taskOpen, { status: 'done', completed_at: new Date().toISOString() }, 'Done')}>Done</Button>
          </>}>
          <div className="space-y-1 text-sm">
            <p><Badge>{taskOpen.type}</Badge> <span className={cn(taskOpen.due_date! < t0 && 'text-red-600')}>Due {fmtDay(taskOpen.due_date)}{taskOpen.due_time ? ` at ${clock(taskOpen.due_time)}` : ''}</span></p>
            {nameOf(taskOpen.lead_id, taskOpen.client_id) && <p className="text-zinc-500">{nameOf(taskOpen.lead_id, taskOpen.client_id)}</p>}
            {taskOpen.notes && <p className="whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">{taskOpen.notes}</p>}
          </div>
        </Modal>
      )}
    </div>
  )
}
