import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, useDraggable, useDroppable, type DragEndEvent } from '@dnd-kit/core'
import { Badge, PageHeader, Spinner, Select, Input, cn } from '@/components/ui'
import { LeadDetail, ClosedWonDialog, ClosedLostDialog, priorityColor } from '@/components/LeadDetail'
import { EventForm } from '@/components/forms'
import { useMut, useRows, useSettings } from '@/lib/hooks'
import { formatMoney } from '@/lib/money'
import { fmtDay, today, daysBetween, addDaysStr } from '@/lib/dates'
import { DEMO_STATUSES } from '@/lib/catalog'
import { WON_STAGE, LOST_STAGE } from '@/lib/settings'
import { scoreLead, callsByLead } from '@/lib/leads'
import { stageSinceMap, isStuck, pipelineOrder, relevantQuote } from '@/lib/pipeline'
import type { Lead, Demo, Quote } from '@/lib/types'

const CLOSED_WINDOW_DAYS = 30
type View = { q: string; prio: string; showClosed: boolean; hideEmpty: boolean }
const VIEW_DEFAULT: View = { q: '', prio: '', showClosed: true, hideEmpty: false }
const digits = (v?: string | null) => (v ?? '').replace(/\D/g, '')

function Card({ lead, demo, quote, since, stages, currency, onOpen, onMove }: {
  lead: Lead; demo?: Demo; quote?: Quote; since: string; stages: string[]; currency: string; onOpen: () => void; onMove: (to: string) => void
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: lead.id })
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined
  const t0 = today()
  const closed = lead.stage === WON_STAGE || lead.stage === LOST_STAGE
  const days = daysBetween(since, t0)
  const stuck = !closed && isStuck(lead, since, t0)
  const unknownStage = !stages.includes(lead.stage)
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={onOpen}
      className={cn('cursor-grab rounded-md border bg-white p-2.5 text-xs shadow-sm transition-shadow hover:shadow dark:bg-zinc-900',
        stuck ? 'border-amber-300 dark:border-amber-800' : 'border-zinc-200 dark:border-zinc-700', lead.do_not_contact && 'opacity-60', isDragging && 'z-50 opacity-80 shadow-lg')}>
      <div className="flex items-start justify-between gap-1">
        <span className="text-sm font-medium leading-tight">{lead.business_name}</span>
        <Badge color={priorityColor(lead.priority)}>{lead.priority[0].toUpperCase()}</Badge>
      </div>
      {lead.industry && <div className="mt-0.5 text-zinc-500">{lead.industry}</div>}
      <div className="mt-1.5 flex flex-wrap gap-1">
        {lead.do_not_contact && <Badge color="red">Do not contact</Badge>}
        {lead.client_id && <Badge color="green">Client</Badge>}
        {unknownStage && <Badge color="amber">Old stage: {lead.stage}</Badge>}
        {lead.estimated_value_cents != null && <Badge>{formatMoney(lead.estimated_value_cents, currency, { whole: true })}</Badge>}
        {lead.potential_mrr_cents != null && <Badge color="green">{formatMoney(lead.potential_mrr_cents, currency, { whole: true })}/mo</Badge>}
        {demo && demo.status !== 'not_required' && <Badge color="violet">Demo: {DEMO_STATUSES.find((s) => s.key === demo.status)?.label}</Badge>}
        {quote && <Badge color="blue">Quote {quote.number}: {quote.status}</Badge>}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 text-[11px] text-zinc-500">
        <span className={stuck ? 'font-medium text-amber-700 dark:text-amber-400' : ''} title={stuck ? 'No follow-up booked — schedule the next step' : undefined}>{days === 0 ? 'Moved here today' : `${days} day${days === 1 ? '' : 's'} here`}{stuck ? ' · no next step' : ''}</span>
        {lead.next_follow_up && <span className={lead.next_follow_up < t0 ? 'text-red-600' : ''}>Next: {fmtDay(lead.next_follow_up, 'MMM d')}</span>}
      </div>
      {/* Move without dragging (handy on a phone). */}
      <select aria-label="Move to stage" value="" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
        onChange={(e) => e.target.value && onMove(e.target.value)}
        className="mt-1.5 w-full rounded border border-zinc-200 bg-transparent px-1 py-0.5 text-[11px] text-zinc-500 dark:border-zinc-700">
        <option value="">Move to…</option>{stages.filter((s) => s !== lead.stage).map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </div>
  )
}

function Column({ stage, leads, children, total, mrr, currency, note }: { stage: string; leads: number; children: React.ReactNode; total: number; mrr: number; currency: string; note?: string }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage })
  return (
    <div ref={setNodeRef} className={cn('flex w-64 shrink-0 flex-col rounded-lg bg-zinc-100/70 dark:bg-zinc-900/60', isOver && 'ring-2 ring-blue-400')}>
      <div className="px-3 pb-1 pt-2.5">
        <div className="flex items-center justify-between text-xs font-semibold"><span>{stage}</span><span className="text-zinc-500">{leads}</span></div>
        <div className="text-[11px] text-zinc-500">{formatMoney(total, currency, { whole: true })}{mrr ? ` · ${formatMoney(mrr, currency, { whole: true })}/mo` : ''}{note ? ` · ${note}` : ''}</div>
      </div>
      <div className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto p-2">{children}</div>
    </div>
  )
}

export default function Pipeline() {
  const { rows: leads, loading } = useRows('leads')
  const { rows: demos } = useRows('demos')
  const { rows: quotes } = useRows('quotes')
  const { rows: activities } = useRows('activities')
  const { settings } = useSettings()
  const m = useMut()
  const nav = useNavigate()
  const [open, setOpen] = useState<{ id: string; tab?: string } | null>(null)
  const [pending, setPending] = useState<{ lead: Lead; to: string } | null>(null)
  const [book, setBook] = useState<Lead | null>(null)
  // Filters are remembered between visits.
  const [v, setV] = useState<View>(() => { try { return { ...VIEW_DEFAULT, ...JSON.parse(localStorage.getItem('wcrm:pipeline-view') ?? '{}') } } catch { return VIEW_DEFAULT } })
  useEffect(() => { localStorage.setItem('wcrm:pipeline-view', JSON.stringify(v)) }, [v])
  const { q, prio, showClosed, hideEmpty } = v
  const upd = (p: Partial<View>) => setV((x) => ({ ...x, ...p }))
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor))
  const cur = settings.currency
  const t0 = today()

  const active = useMemo(() => {
    const s = q.trim().toLowerCase(), qd = digits(s)
    return leads.filter((l) => !l.archived_at && (!prio || l.priority === prio) && (!s
      || [l.business_name, l.contact_name, l.email, l.industry, l.location, ...(l.tags ?? [])].some((x) => x?.toLowerCase().includes(s))
      || (qd.length >= 4 && digits(l.phone).includes(qd))))
  }, [leads, q, prio])
  const demoOf = useMemo(() => new Map(demos.map((d) => [d.lead_id, d])), [demos])
  const quoteOf = useMemo(() => {
    const by = new Map<string, Quote[]>()
    for (const x of quotes) if (x.lead_id) by.set(x.lead_id, [...(by.get(x.lead_id) ?? []), x])
    return new Map([...by].map(([k, list]) => [k, relevantQuote(list)]))
  }, [quotes])
  const since = useMemo(() => stageSinceMap(leads, activities), [leads, activities])
  const order = useMemo(() => { const calls = callsByLead(activities); const sc = new Map(leads.map((l) => [l.id, scoreLead(l, settings.scoring, calls.get(l.id)).total])); return pipelineOrder(t0, (l) => sc.get(l.id) ?? 0) }, [leads, settings.scoring, t0, activities])
  const isClosed = (s: string) => s === WON_STAGE || s === LOST_STAGE
  // Do-not-contact leads stay visible but don't count toward the open pipeline.
  const openPipeline = active.filter((l) => !isClosed(l.stage) && !l.do_not_contact && !l.client_id)
  const pipeValue = openPipeline.reduce((a, l) => a + (l.estimated_value_cents ?? 0), 0)
  const pipeMrr = openPipeline.reduce((a, l) => a + (l.potential_mrr_cents ?? 0), 0)

  const move = async (lead: Lead, to: string) => {
    if (to === lead.stage) return
    if (lead.client_id && lead.stage === WON_STAGE && !confirm(`${lead.business_name} is already a client. Move them back to "${to}"? (The client record stays as it is.)`)) return
    if (to === WON_STAGE) {
      // Already a client: just put the card back, no second conversion.
      if (lead.client_id) { await m.update('leads', lead.id, { stage: to }); await m.logActivity({ kind: 'stage_change', lead_id: lead.id, subject: `${lead.stage} → ${to}` }); return }
      return setPending({ lead, to })
    }
    if (to === LOST_STAGE) return setPending({ lead, to })
    const reopened = lead.stage === LOST_STAGE
    await m.update('leads', lead.id, { stage: to, ...(reopened ? { lost_reason: null } : {}) })
    await m.logActivity({ kind: 'stage_change', lead_id: lead.id, subject: `${lead.stage} → ${to}${reopened ? ' (reopened)' : ''}`, body: reopened && lead.lost_reason ? `Previously lost: ${lead.lost_reason}` : null })
    // Offer the obvious next step for a few stages.
    if (to === 'Consultation Scheduled' && confirm(`Book the consultation with ${lead.business_name} on the calendar now?`)) setBook(lead)
    else if (to === 'Quote Sent' && !quotes.some((x) => x.lead_id === lead.id && ['draft', 'sent', 'accepted'].includes(x.status)) && confirm(`There's no quote for ${lead.business_name} yet. Start one now?`)) nav(`/finances?tab=quotes&new=1&lead=${lead.id}`)
    else if (to === 'Demo Sent' && !demos.some((d) => d.lead_id === lead.id && d.demo_url) && confirm(`No demo link is recorded for ${lead.business_name}. Open their demo section to add it?`)) setOpen({ id: lead.id, tab: 'demo' })
  }
  const onDragEnd = async (e: DragEndEvent) => {
    const lead = leads.find((l) => l.id === e.active.id)
    const to = e.over?.id as string | undefined
    if (lead && to) await move(lead, to)
  }

  if (loading) return <Spinner />
  const cutoff = addDaysStr(t0, -CLOSED_WINDOW_DAYS)
  const columns = settings.stages.filter((s) => showClosed || !isClosed(s)).map((s) => {
    let ls = active.filter((l) => l.stage === s || (s === settings.stages[0] && !settings.stages.includes(l.stage)))
    let older = 0
    if (isClosed(s)) { const recent = ls.filter((l) => (since.get(l.id) ?? '') >= cutoff); older = ls.length - recent.length; ls = recent }
    return { s, ls: [...ls].sort(order), older }
  }).filter((c) => !hideEmpty || c.ls.length > 0 || c.older > 0)

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Sales Pipeline" sub={<>Open pipeline (estimate, not revenue): <b>{formatMoney(pipeValue, cur, { whole: true })}</b> development + <b>{formatMoney(pipeMrr, cur, { whole: true })}</b>/mo potential</>}>
        <Input className="w-56" placeholder="Search name, phone, industry…" value={q} onChange={(e) => upd({ q: e.target.value })} />
        <Select className="w-32" value={prio} onChange={(e) => upd({ prio: e.target.value })}><option value="">Any priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></Select>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-zinc-900" checked={showClosed} onChange={(e) => upd({ showClosed: e.target.checked })} />Closed (last {CLOSED_WINDOW_DAYS} days)</label>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-zinc-900" checked={hideEmpty} onChange={(e) => upd({ hideEmpty: e.target.checked })} />Hide empty stages</label>
      </PageHeader>
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-4">
          {columns.map(({ s, ls, older }) => (
            <Column key={s} stage={s} leads={ls.length} currency={cur} note={older ? `${older} older on Leads` : undefined}
              total={ls.reduce((a, l) => a + (l.estimated_value_cents ?? 0), 0)} mrr={ls.reduce((a, l) => a + (l.potential_mrr_cents ?? 0), 0)}>
              {ls.slice(0, 150).map((l) => <Card key={l.id} lead={l} demo={demoOf.get(l.id)} quote={quoteOf.get(l.id)} since={since.get(l.id) ?? t0} stages={settings.stages} currency={cur} onOpen={() => setOpen({ id: l.id })} onMove={(to) => move(l, to)} />)}
              {ls.length > 150 && <div className="text-center text-[11px] text-zinc-500">+{ls.length - 150} more — use search</div>}
            </Column>
          ))}
        </div>
      </DndContext>
      {open && <LeadDetail key={open.id + (open.tab ?? '')} leadId={open.id} initialTab={open.tab} onClose={() => setOpen(null)} />}
      {pending?.to === WON_STAGE && <ClosedWonDialog lead={pending.lead} onClose={() => setPending(null)} />}
      {pending?.to === LOST_STAGE && <ClosedLostDialog lead={pending.lead} onClose={() => setPending(null)} />}
      {book && <EventForm open onClose={() => setBook(null)} defaults={{ title: `Consultation — ${book.business_name}`, type: 'Client consultation', lead_id: book.id }} />}
    </div>
  )
}
