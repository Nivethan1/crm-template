import { useState, useMemo, type ReactNode } from 'react'
import { Button, Field, Input, Modal, Select, Textarea, MoneyInput, Checkbox, Badge } from './ui'
import { useMut, useRows, useSettings, useLookup } from '@/lib/hooks'
import type { Lead, Task, CalEvent, Expense, Client } from '@/lib/types'
import { blankLead, findDuplicates } from '@/lib/leads'
import { WEBSITE_CONDITIONS, TASK_TYPES, EVENT_TYPES, EXPENSE_CATEGORIES, CALL_OUTCOMES, CONSENT_BASES } from '@/lib/catalog'
import { today, localToIso, isoToLocal, addDaysStr } from '@/lib/dates'
import { tasksForCallOutcome, task as mkTask, unansweredStreak, GIVE_UP_PAUSE_DAYS } from '@/lib/automation'
import { uploadPrivateFile, MODE } from '@/lib/db'
import { syncLinkedTask } from '@/lib/calendar'

/** Select a lead or client. Value format: "lead:<id>" | "client:<id>" | "". */
export function EntityPicker({ value, onChange, allowLeads = true, allowClients = true }: { value: string; onChange: (v: string) => void; allowLeads?: boolean; allowClients?: boolean }) {
  const { leads, clients } = useLookup()
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— none —</option>
      {allowClients && clients.length > 0 && <optgroup label="Clients">{clients.filter((c) => !c.archived_at).map((c) => <option key={c.id} value={`client:${c.id}`}>{c.business_name}</option>)}</optgroup>}
      {allowLeads && leads.length > 0 && <optgroup label="Leads">{leads.filter((l) => !l.archived_at && !l.client_id).map((l) => <option key={l.id} value={`lead:${l.id}`}>{l.business_name}</option>)}</optgroup>}
    </Select>
  )
}
export const splitEntity = (v: string) => ({ lead_id: v.startsWith('lead:') ? v.slice(5) : null, client_id: v.startsWith('client:') ? v.slice(7) : null })
export const joinEntity = (lead_id?: string | null, client_id?: string | null) => (client_id ? `client:${client_id}` : lead_id ? `lead:${lead_id}` : '')

// ---------------- Lead ----------------
export function LeadForm({ open, onClose, lead, onSaved }: { open: boolean; onClose: () => void; lead?: Lead | null; onSaved?: (l: Lead) => void }) {
  const { settings } = useSettings()
  const { rows: leads } = useRows('leads')
  const m = useMut()
  const [f, setF] = useState<Partial<Lead>>(() => lead ?? blankLead())
  const [more, setMore] = useState(!!lead)
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(f) !== JSON.stringify(lead ?? blankLead())
  const set = (k: keyof Lead, v: any) => setF((x) => ({ ...x, [k]: v === '' ? null : v }))
  const dups = useMemo(() => (f.business_name || f.phone || f.email || f.website ? findDuplicates(f, leads) : []), [f.business_name, f.phone, f.email, f.website, f.location, leads])

  const save = async () => {
    if (!f.business_name?.trim()) return m.toast('Business name is required', 'err')
    setBusy(true)
    try {
      let saved: Lead
      if (lead) saved = await m.update('leads', lead.id, f, 'Lead updated')
      else {
        saved = await m.insert('leads', { ...f, business_name: f.business_name.trim() }, 'Lead added')
        if (settings.automation.initial_outreach_task && !saved.do_not_contact)
          await m.insert('tasks', mkTask({ type: 'Cold call', title: `First contact — ${saved.business_name}`, lead_id: saved.id, due_date: today(), dedupe_key: `initial:${saved.id}` })).catch(() => {})
      }
      onSaved?.(saved); onClose()
    } finally { setBusy(false) }
  }

  const txt = (k: keyof Lead, label: string, props: any = {}) => <Field label={label}><Input value={(f[k] as any) ?? ''} onChange={(e) => set(k, e.target.value)} {...props} /></Field>
  return (
    <Modal open={open} onClose={onClose} dirty={dirty} wide title={lead ? `Edit ${lead.business_name}` : 'New lead'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Business name *" className="sm:col-span-2"><Input autoFocus value={f.business_name ?? ''} onChange={(e) => setF((x) => ({ ...x, business_name: e.target.value }))} /></Field>
        {dups.length > 0 && (
          <div className="sm:col-span-2 rounded-md bg-amber-50 p-2.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            Possible duplicate: {dups.slice(0, 3).map((d) => `${d.lead.business_name} (${d.reasons.join(', ')})`).join('; ')}
          </div>
        )}
        {txt('gbp_url', 'Google Business Profile link', { placeholder: 'Paste the link from Google Maps → Share' })}
          <Field label="Google rating" hint="from their profile"><Input type="number" step="0.1" min="0" max="5" value={f.google_rating ?? ''} onChange={(e) => set('google_rating', e.target.value === '' ? null : Number(e.target.value))} /></Field>
          <Field label="Number of reviews"><Input type="number" min="0" value={f.review_count ?? ''} onChange={(e) => set('review_count', e.target.value === '' ? null : Number(e.target.value))} /></Field>
        <Field label="About the business" hint="copy from their Google profile: services, hours, what reviews praise" className="sm:col-span-2"><Textarea value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} placeholder="e.g. Family-run barber since 2009. Cuts, fades, beard trims. Open Tue–Sat 9–6. Reviews mention friendly staff and fair prices." /></Field>
        {txt('industry', 'Industry', { list: 'industries' })}
        <datalist id="industries">{settings.scoring.target_industries.map((i) => <option key={i} value={i} />)}</datalist>
        {txt('location', 'Location')}
        {txt('phone', 'Phone', { type: 'tel' })}
        {txt('email', 'Email', { type: 'email' })}
        {txt('contact_name', 'Contact person')}
        {txt('website', 'Existing website')}
        <Field label="Website condition">
          <Select value={f.website_condition ?? 'unknown'} onChange={(e) => set('website_condition', e.target.value)}>
            {WEBSITE_CONDITIONS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </Select>
        </Field>
        <Field label="Priority">
          <Select value={f.priority ?? 'medium'} onChange={(e) => set('priority', e.target.value)}>
            <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </Select>
        </Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
      <button className="mt-3 text-xs font-medium text-blue-600 hover:underline" onClick={() => setMore(!more)}>{more ? 'Hide' : 'Show'} more fields</button>
      {more && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {txt('contact_position', 'Contact position')}
          {txt('secondary_contact', 'Secondary contact')}
          {txt('address', 'Address')}
          {txt('source', 'Lead source', { list: 'sources' })}
          <datalist id="sources">{['Google Maps', 'Cold call', 'Cold email', 'In person', 'Referral', 'Website', 'Social media'].map((s) => <option key={s} value={s} />)}</datalist>
          {txt('maps_url', 'Google Maps URL')}
          {txt('social_links', 'Social media links')}
          <Field label="Pipeline stage"><Select value={f.stage ?? 'New Lead'} onChange={(e) => set('stage', e.target.value)}>{settings.stages.map((s) => <option key={s}>{s}</option>)}</Select></Field>
          <Field label="Estimated development value"><MoneyInput value={f.estimated_value_cents} onChange={(v) => set('estimated_value_cents', v)} /></Field>
          <Field label="Potential monthly revenue"><MoneyInput value={f.potential_mrr_cents} onChange={(v) => set('potential_mrr_cents', v)} /></Field>
          <Field label="Next follow-up"><Input type="date" value={f.next_follow_up ?? ''} onChange={(e) => set('next_follow_up', e.target.value)} /></Field>
          <Field label="Score override (0–100)" hint="blank = automatic"><Input type="number" min="0" max="100" value={f.score_override ?? ''} onChange={(e) => set('score_override', e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value))))} /></Field>
          <Field label="Website opportunities" className="sm:col-span-2"><Textarea value={f.opportunities ?? ''} onChange={(e) => set('opportunities', e.target.value)} /></Field>
          <Field label="SEO opportunities"><Textarea value={f.seo_opportunities ?? ''} onChange={(e) => set('seo_opportunities', e.target.value)} /></Field>
          <Field label="AEO opportunities"><Textarea value={f.aeo_opportunities ?? ''} onChange={(e) => set('aeo_opportunities', e.target.value)} /></Field>
          <Field label="Tags" hint="comma separated"><Input value={(f.tags ?? []).join(', ')} onChange={(e) => setF((x) => ({ ...x, tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) }))} /></Field>
          <Field label="Outreach consent / contact basis" hint="anti-spam law"><Select value={f.consent_basis ?? ''} onChange={(e) => set('consent_basis', e.target.value)}>
            <option value="">Not recorded</option>
            {CONSENT_BASES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </Select></Field>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <Checkbox checked={!!f.do_not_contact} onChange={(v) => set('do_not_contact', v)} label="Do not contact" />
            <Checkbox checked={!!f.unsubscribed} onChange={(v) => set('unsubscribed', v)} label="Unsubscribed from emails" />
          </div>
        </div>
      )}
    </Modal>
  )
}

// ---------------- Task ----------------
export function TaskForm({ open, onClose, task, defaults }: { open: boolean; onClose: () => void; task?: Task | null; defaults?: Partial<Task> }) {
  const m = useMut()
  const init: Partial<Task> = task ?? { type: 'Follow-up', title: '', due_date: today(), priority: 'medium', status: 'open', ...defaults }
  const [f, setF] = useState<Partial<Task>>(init)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Task, v: any) => setF((x) => ({ ...x, [k]: v === '' ? null : v }))
  const save = async () => {
    if (!f.title?.trim()) return m.toast('Title is required', 'err')
    setBusy(true)
    try { if (task) await m.update('tasks', task.id, f, 'Task updated'); else await m.insert('tasks', f, 'Task added'); onClose() } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} dirty={JSON.stringify(f) !== JSON.stringify(init)} title={task ? 'Edit task' : 'New task'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title *" className="col-span-2"><Input autoFocus value={f.title ?? ''} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field label="Type"><Select value={f.type} onChange={(e) => set('type', e.target.value)}>{TASK_TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <Field label="Priority"><Select value={f.priority} onChange={(e) => set('priority', e.target.value)}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></Select></Field>
        <Field label="Due date"><Input type="date" value={f.due_date ?? ''} onChange={(e) => set('due_date', e.target.value)} /></Field>
        <Field label="Due time"><Input type="time" value={f.due_time ?? ''} onChange={(e) => set('due_time', e.target.value)} /></Field>
        <Field label="Related to" className="col-span-2"><EntityPicker value={joinEntity(f.lead_id, f.client_id)} onChange={(v) => setF((x) => ({ ...x, ...splitEntity(v) }))} /></Field>
        <Field label="Notes" className="col-span-2"><Textarea value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

// ---------------- Calendar event ----------------
export function EventForm({ open, onClose, event, defaults }: { open: boolean; onClose: () => void; event?: CalEvent | null; defaults?: Partial<CalEvent> }) {
  const m = useMut()
  const startDefault = `${today()}T10:00`
  const [f, setF] = useState(() => ({
    title: event?.title ?? defaults?.title ?? '', type: event?.type ?? defaults?.type ?? 'Client meeting',
    start: event ? isoToLocal(event.starts_at) : defaults?.starts_at ? isoToLocal(defaults.starts_at) : startDefault,
    end: event?.ends_at ? isoToLocal(event.ends_at) : '', all_day: event?.all_day ?? false,
    entity: joinEntity(event?.lead_id ?? defaults?.lead_id, event?.client_id ?? defaults?.client_id),
    location: event?.location ?? '', notes: event?.notes ?? '', reminder: !event,
  }))
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!f.title.trim() || !f.start) return m.toast('Title and start are required', 'err')
    if (f.end && f.end < f.start) return m.toast('End must be after start', 'err')
    setBusy(true)
    try {
      const row = { title: f.title.trim(), type: f.type, starts_at: localToIso(f.start), ends_at: f.end ? localToIso(f.end) : null, all_day: f.all_day, location: f.location || null, notes: f.notes || null, ...splitEntity(f.entity) }
      if (event) {
        await m.update('events', event.id, row, 'Event updated')
        if (await syncLinkedTask({ ...event, ...row })) await m.invalidate('tasks') // keep its task on the same date/time
      }
      else {
        const ev = await m.insert('events', row, 'Event added')
        if (f.reminder && ['Client consultation', 'Client meeting', 'Demo presentation'].includes(f.type))
          await m.insert('tasks', mkTask({ type: f.type === 'Client consultation' ? 'Consultation' : 'Client meeting', title: `${f.title}`, due_date: f.start.slice(0, 10), due_time: f.start.slice(11, 16), lead_id: row.lead_id, client_id: row.client_id, priority: 'high', dedupe_key: `event:${ev.id}` })).catch(() => {})
      }
      onClose()
    } finally { setBusy(false) }
  }
  const del = async () => { if (event && confirm('Delete this event?')) { await m.remove('events', event.id, 'Event deleted'); if (await syncLinkedTask(event, true)) await m.invalidate('tasks'); onClose() } }
  return (
    <Modal open={open} onClose={onClose} title={event ? 'Edit event' : 'New event'} footer={<>{event && <Button variant="danger" className="mr-auto" onClick={del}>Delete</Button>}<Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title *" className="col-span-2"><Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{EVENT_TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <div className="flex items-end pb-2"><Checkbox checked={f.all_day} onChange={(v) => setF({ ...f, all_day: v })} label="All day" /></div>
        <Field label="Start *"><Input type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
        <Field label="End"><Input type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field>
        <Field label="Related to" className="col-span-2"><EntityPicker value={f.entity} onChange={(v) => setF({ ...f, entity: v })} /></Field>
        <Field label="Location" className="col-span-2"><Input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
        <Field label="Notes" className="col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {!event && <Checkbox className="col-span-2" checked={f.reminder} onChange={(v) => setF({ ...f, reminder: v })} label="Create a linked task for meetings/consultations" />}
      </div>
    </Modal>
  )
}

// ---------------- Expense ----------------
export function ExpenseForm({ open, onClose, expense }: { open: boolean; onClose: () => void; expense?: Expense | null }) {
  const m = useMut()
  const { rows: projects } = useRows('projects')
  const [f, setF] = useState<Partial<Expense>>(expense ?? { date: today(), category: 'Website builder and development tools', amount_cents: 0, recurring: false })
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Expense, v: any) => setF((x) => ({ ...x, [k]: v === '' ? null : v }))
  const save = async () => {
    if (!f.date || f.amount_cents == null || f.amount_cents < 0) return m.toast('Date and a valid amount are required', 'err')
    setBusy(true)
    try {
      let receipt_path = f.receipt_path ?? null
      if (file) receipt_path = await uploadPrivateFile(file)
      if (expense) await m.update('expenses', expense.id, { ...f, receipt_path }, 'Expense updated')
      else await m.insert('expenses', { ...f, receipt_path }, 'Expense recorded')
      onClose()
    } catch (e) { m.toast((e as Error).message, 'err') } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={expense ? 'Edit expense' : 'New expense'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date *"><Input type="date" value={f.date ?? ''} onChange={(e) => set('date', e.target.value)} /></Field>
        <Field label="Amount *"><MoneyInput value={f.amount_cents} onChange={(v) => set('amount_cents', v ?? 0)} /></Field>
        <Field label="Vendor"><Input value={f.vendor ?? ''} onChange={(e) => set('vendor', e.target.value)} /></Field>
        <Field label="Category"><Select value={f.category} onChange={(e) => set('category', e.target.value)}>{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Tax paid"><MoneyInput value={f.tax_cents} onChange={(v) => set('tax_cents', v)} /></Field>
        <Field label="Payment method"><Input value={f.method ?? ''} onChange={(e) => set('method', e.target.value)} placeholder="Credit card, debit…" /></Field>
        <Field label="Related client"><EntityPicker allowLeads={false} value={joinEntity(null, f.client_id)} onChange={(v) => set('client_id', splitEntity(v).client_id)} /></Field>
        <Field label="Related project"><Select value={f.project_id ?? ''} onChange={(e) => set('project_id', e.target.value)}><option value="">— none —</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field>
        <Field label="Description" className="col-span-2"><Input value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} /></Field>
        <Field label="Receipt" className="col-span-2" hint={MODE === 'local' ? '(requires Supabase storage)' : f.receipt_path ? '(attached — choose a file to replace)' : ''}>
          <Input type="file" accept="image/*,application/pdf" disabled={MODE === 'local'} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Checkbox className="col-span-2" checked={!!f.recurring} onChange={(v) => set('recurring', v)} label="Recurring expense" />
        <Field label="Notes" className="col-span-2"><Textarea value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

// ---------------- Call log ----------------
export function CallLogForm({ open, onClose, lead, onLogged, side, onNext }: { open: boolean; onClose: () => void; lead?: Lead | null; onLogged?: () => void; side?: ReactNode; onNext?: () => void }) {
  const { settings } = useSettings()
  const { rows: leads } = useRows('leads')
  const m = useMut()
  const [leadId, setLeadId] = useState(lead?.id ?? '')
  const [outcome, setOutcome] = useState('no_answer')
  const [notes, setNotes] = useState('')
  const [duration, setDuration] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [nextAction, setNextAction] = useState('')
  const [checkBack, setCheckBack] = useState(true)
  const [busy, setBusy] = useState(false)
  const { rows: acts } = useRows('activities')
  const target = lead ?? leads.find((l) => l.id === leadId) ?? null
  const unanswered = ['no_answer', 'voicemail'].includes(outcome)
  const attempts = target && unanswered ? unansweredStreak(acts, target.id) + 1 : 0
  const max = settings.automation.max_call_attempts ?? 3
  const givingUp = unanswered && !followUp && max > 0 && attempts >= max

  const save = async (next = false) => {
    if (!target) return m.toast('Choose a lead', 'err')
    if (outcome === 'callback' && !followUp) return m.toast('Pick the callback date', 'err')
    setBusy(true)
    try {
      const label = CALL_OUTCOMES.find((o) => o.key === outcome)!.label
      await m.logActivity({ kind: 'call', lead_id: target.id, outcome, duration_min: duration ? Number(duration) : null, subject: label, body: [notes, nextAction && `Next: ${nextAction}`].filter(Boolean).join('\n') || null }, target)
      const patch: Partial<Lead> = {}
      const idx = settings.stages.indexOf(target.stage)
      const at = (s: string) => settings.stages.indexOf(s)
      const advance = (s: string) => { if (at(s) > idx) patch.stage = s }
      if (target.stage === 'New Lead') patch.stage = ['no_answer', 'voicemail', 'wrong_number'].includes(outcome) ? 'Contact Attempted' : 'Contacted'
      if (['spoke_dm', 'gatekeeper', 'dm_unavailable', 'callback', 'not_interested'].includes(outcome)) advance('Contacted')
      if (outcome === 'interested') advance('Interested')
      if (outcome === 'consultation' || outcome === 'meeting') advance('Consultation Scheduled')
      if (outcome === 'dnc') { patch.do_not_contact = true }
      if (outcome === 'not_interested') patch.priority = 'low'
      if (outcome === 'closed') patch.stage = 'Closed Won'
      const tasks = outcome === 'dnc' || outcome === 'wrong_number' ? [] : tasksForCallOutcome(target, outcome, settings, followUp || null, { attempts, checkBack })
      const retry = tasks.find((t) => t.dedupe_key?.startsWith('retry:'))
      const back = tasks.find((t) => t.dedupe_key?.startsWith('checkback:'))
      if (followUp) patch.next_follow_up = followUp
      else if (retry) patch.next_follow_up = retry.due_date // keeps the lead out of the call queue until the retry date
      else if (givingUp) { patch.next_follow_up = addDaysStr(today(), GIVE_UP_PAUSE_DAYS); patch.priority = 'low' }
      else if (back) patch.next_follow_up = back.due_date
      if (Object.keys(patch).length) await m.update('leads', target.id, patch)
      if (patch.stage && patch.stage !== target.stage) await m.logActivity({ kind: 'stage_change', lead_id: target.id, subject: `${target.stage} → ${patch.stage}` })
      for (const t of tasks) await m.insert('tasks', t).catch(() => {})
      m.toast(`Call logged: ${label}${outcome === 'closed' ? ' — open the pipeline to complete Closed Won steps' : ''}`)
      onLogged?.()
      if (next && onNext) onNext(); else onClose()
    } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} wide={side ? 'xl' : undefined} title={target ? `Call — ${target.business_name}` : 'Log call'} footer={<><Button variant="ghost" onClick={onClose}>{onNext ? 'Stop calling' : 'Cancel'}</Button>{onNext && <Button variant="outline" onClick={onNext}>Skip</Button>}<Button variant={onNext ? 'outline' : undefined} loading={busy} onClick={() => save()}>Save call</Button>{onNext && <Button loading={busy} onClick={() => save(true)}>Save & next</Button>}</>}>
      <div className={side ? 'grid gap-4 lg:grid-cols-2' : ''}>
      {side && <div className="min-w-0">{side}</div>}
      <div className="space-y-3">
        {!lead && <Field label="Lead"><Select value={leadId} onChange={(e) => setLeadId(e.target.value)}><option value="">Choose…</option>{leads.filter((l) => !l.archived_at).map((l) => <option key={l.id} value={l.id}>{l.business_name}</option>)}</Select></Field>}
        {target?.do_not_contact && <Badge color="red">Marked do-not-contact</Badge>}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {CALL_OUTCOMES.map((o) => (
            <button key={o.key} onClick={() => setOutcome(o.key)} className={`rounded-md border px-2 py-1.5 text-left text-xs ${outcome === o.key ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900' : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800'}`}>{o.label}</button>
          ))}
        </div>
        <Field label="Notes"><Textarea autoFocus value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Duration (min)"><Input type="number" min="0" value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
          <Field label={outcome === 'callback' ? 'Callback date *' : 'Follow-up date'} hint={['no_answer', 'voicemail'].includes(outcome) && !followUp ? `(default +${settings.automation.no_answer_retry_business_days} business days)` : ''}>
            <Input type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} min={today()} />
          </Field>
          <Field label="Next action"><Input value={nextAction} onChange={(e) => setNextAction(e.target.value)} /></Field>
        </div>
        {givingUp && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">That's {attempts} unanswered calls in a row. Calls stop here: you get a task to try email instead, and the lead comes back to your call list in {GIVE_UP_PAUSE_DAYS} days. Set a follow-up date to keep calling.</p>}
        {outcome === 'not_interested' && <Checkbox checked={checkBack} onChange={setCheckBack} label="Check back in 3 months" />}
        <p className="text-[11px] text-zinc-500">The call time is recorded automatically. Follow-up tasks are created without duplicates.</p>
      </div>
      </div>
    </Modal>
  )
}

// ---------------- Client ----------------
export function ClientForm({ open, onClose, client, onSaved }: { open: boolean; onClose: () => void; client?: Client | null; onSaved?: (c: Client) => void }) {
  const m = useMut()
  const [f, setF] = useState<Partial<Client>>(client ?? { business_name: '', status: 'onboarding', acquired_on: today() })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Client, v: any) => setF((x) => ({ ...x, [k]: v === '' ? null : v }))
  const save = async () => {
    if (!f.business_name?.trim()) return m.toast('Business name is required', 'err')
    setBusy(true)
    try { const c = client ? await m.update('clients', client.id, f, 'Client updated') : await m.insert('clients', f, 'Client added'); onSaved?.(c); onClose() } finally { setBusy(false) }
  }
  const txt = (k: keyof Client, label: string, cls = '') => <Field label={label} className={cls}><Input value={(f[k] as any) ?? ''} onChange={(e) => set(k, e.target.value)} /></Field>
  return (
    <Modal open={open} onClose={onClose} wide title={client ? `Edit ${client.business_name}` : 'New client'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Business name *" className="sm:col-span-2"><Input autoFocus value={f.business_name ?? ''} onChange={(e) => setF({ ...f, business_name: e.target.value })} /></Field>
        {txt('contact_name', 'Contact person')}{txt('email', 'Email')}{txt('phone', 'Phone')}{txt('website', 'Website URL')}
        {txt('address', 'Address', 'sm:col-span-2')}
        <Field label="Status"><Select value={f.status} onChange={(e) => set('status', e.target.value)}>{['onboarding', 'active', 'paused', 'completed', 'inactive', 'cancelled'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</Select></Field>
        <Field label="Client since"><Input type="date" value={f.acquired_on ?? ''} onChange={(e) => set('acquired_on', e.target.value)} /></Field>
        {txt('payment_terms', 'Payment terms', 'sm:col-span-2')}
        <Field label="Contract information" className="sm:col-span-2"><Textarea value={f.contract_notes ?? ''} onChange={(e) => set('contract_notes', e.target.value)} /></Field>
        <Field label="Hosting information" className="sm:col-span-2" hint="never store passwords here"><Textarea value={f.hosting_notes ?? ''} onChange={(e) => set('hosting_notes', e.target.value)} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

export const defaultDue = (days: number) => addDaysStr(today(), days)
