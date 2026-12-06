import { useEffect, useMemo, useState } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { Plus, Pencil, ExternalLink } from 'lucide-react'
import { Badge, Button, Card, Empty, Field, Input, Modal, MoneyInput, PageHeader, Select, Spinner, Stat, Table, Tabs, Textarea, th, td, Checkbox } from '@/components/ui'
import { ClientForm, TaskForm } from '@/components/forms'
import { ActivityTimeline, TaskList } from '@/components/LeadDetail'
import { EmailModal } from '@/components/EmailComposer'
import { useMut, useRows, useSettings } from '@/lib/hooks'
import { useLeaveGuard } from '@/lib/leave'
import type { Client, ClientService, Domain, Project } from '@/lib/types'
import { PROJECT_STAGES } from '@/lib/types'
import { formatMoney } from '@/lib/money'
import { fmtDay, today, nowIso, dayOf } from '@/lib/dates'
import { computeMRR, invoiceStatus, balance, invoiceTotal, duePeriods } from '@/lib/finance'
import { DEFAULT_CHECKLIST, recurringInvoice, launchProject, LAUNCH_NOTE } from '@/lib/workflows'
import { exportRows } from '@/lib/spreadsheet'

const STATUS_COLOR: Record<string, any> = { onboarding: 'blue', active: 'green', paused: 'amber', completed: 'gray', inactive: 'gray', cancelled: 'red' }

export default function Clients() {
  const { rows: clients, loading } = useRows('clients')
  const { rows: services } = useRows('client_services')
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const { settings } = useSettings()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [adding, setAdding] = useState(false)
  const id = params.get('id')
  const owing = useMemo(() => {
    const m = new Map<string, { out: number; overdue: number }>()
    for (const i of invoices) {
      if (!i.client_id) continue
      const st = invoiceStatus(i, payments)
      if (!['sent', 'partially_paid', 'overdue'].includes(st)) continue
      const x = m.get(i.client_id) ?? { out: 0, overdue: 0 }
      const b = balance(i, payments)
      m.set(i.client_id, { out: x.out + b, overdue: x.overdue + (st === 'overdue' ? b : 0) })
    }
    return m
  }, [invoices, payments])
  const list = clients.filter((c) => (!status ? !c.archived_at : c.status === status) && (!q || `${c.business_name} ${c.contact_name} ${c.email}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (owing.get(b.id)?.overdue ?? 0) - (owing.get(a.id)?.overdue ?? 0) || (owing.get(b.id)?.out ?? 0) - (owing.get(a.id)?.out ?? 0) || a.business_name.localeCompare(b.business_name))

  if (id) return <ClientProfile id={id} onBack={() => setParams({})} />
  return (
    <div>
      <PageHeader title="Clients" sub={`${clients.filter((c) => c.status === 'active').length} active · MRR ${formatMoney(computeMRR(services), settings.currency)}`}>
        <Button variant="outline" onClick={() => exportRows(clients.map((c) => ({ 'Business Name': c.business_name, Contact: c.contact_name, Email: c.email, Phone: c.phone, Website: c.website, Status: c.status, 'Client Since': c.acquired_on, Notes: c.notes })), `clients-${today()}`, 'xlsx', 'Clients')}>Export</Button>
        <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New client</Button>
      </PageHeader>
      <div className="mb-3 flex gap-2"><Input className="w-64" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} /><Select className="w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All (not archived)</option>{Object.keys(STATUS_COLOR).map((s) => <option key={s} value={s}>{s}</option>)}</Select></div>
      {loading ? <Spinner /> : list.length === 0 ? <Empty title="No clients yet">Convert a lead from the pipeline (Closed Won) or add a client directly.</Empty> : (
        <Table>
          <thead><tr>{['Business', 'Contact', 'Status', 'Services', 'MRR', 'Outstanding', 'Since'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{list.map((c) => {
            const svc = services.filter((s) => s.client_id === c.id && s.status === 'active')
            const { out = 0, overdue = 0 } = owing.get(c.id) ?? {}
            return (
              <tr key={c.id} className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => setParams({ id: c.id })}>
                <td className={td + ' font-medium'}>{c.business_name}</td><td className={td}>{c.contact_name ?? '—'}<div className="text-xs text-zinc-500">{c.email}</div></td>
                <td className={td}><Badge color={STATUS_COLOR[c.status]}>{c.status}</Badge></td><td className={td}>{svc.map((s) => <Badge key={s.id} className="mr-1">{s.name}</Badge>)}</td>
                <td className={td}>{formatMoney(computeMRR(svc), settings.currency)}</td><td className={td + (overdue ? ' text-red-600' : out ? ' text-amber-600' : '')}>{formatMoney(out, settings.currency)}{overdue > 0 && <div className="text-xs">{formatMoney(overdue, settings.currency)} overdue</div>}</td><td className={td}>{fmtDay(c.acquired_on)}</td>
              </tr>
            )
          })}</tbody>
        </Table>
      )}
      {adding && <ClientForm open onClose={() => setAdding(false)} onSaved={(c) => setParams({ id: c.id })} />}
    </div>
  )
}

function ClientProfile({ id, onBack }: { id: string; onBack: () => void }) {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'overview'
  const setTab = (t: string) => setParams({ id, tab: t })
  const { rows: clients } = useRows('clients')
  const { rows: services } = useRows('client_services')
  const { rows: invoices } = useRows('invoices')
  const { rows: payments } = useRows('payments')
  const { rows: quotes } = useRows('quotes')
  const { rows: tasks } = useRows('tasks')
  const { rows: acts } = useRows('activities')
  const { rows: projects } = useRows('projects')
  const { rows: domains } = useRows('domains')
  const { rows: consultations } = useRows('consultations')
  const { settings } = useSettings()
  const m = useMut()
  const nav = useNavigate()
  const [modal, setModal] = useState<null | 'edit' | 'task' | 'email'>(null)
  const c = clients.find((x) => x.id === id)
  if (!c) return <Spinner />
  const svc = services.filter((s) => s.client_id === id)
  const inv = invoices.filter((i) => i.client_id === id)
  const pays = payments.filter((p) => p.client_id === id || inv.some((i) => i.id === p.invoice_id))
  const outstanding = inv.reduce((a, i) => a + (['sent', 'partially_paid', 'overdue'].includes(invoiceStatus(i, payments)) ? balance(i, payments) : 0), 0)
  const paid = pays.reduce((a, p) => a + p.amount_cents, 0)
  const commActs = acts.filter((a) => a.client_id === id || (c.lead_id && a.lead_id === c.lead_id)).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={onBack}>← Clients</Button>
        <h1 className="text-xl font-semibold">{c.business_name}</h1>
        <Badge color={STATUS_COLOR[c.status]}>{c.status}</Badge>
        <div className="ml-auto flex flex-wrap gap-2">
          <Select className="w-36" value={c.status} onChange={(e) => m.update('clients', c.id, { status: e.target.value as any }, 'Status updated')}>{Object.keys(STATUS_COLOR).map((s) => <option key={s} value={s}>{s}</option>)}</Select>
          <Button variant="outline" onClick={() => setModal('email')}>Email</Button>
          <Button variant="outline" onClick={() => nav(`/finances?tab=quotes&new=1&client=${c.id}`)}>Quote</Button>
          <Button variant="outline" onClick={() => nav(`/finances?tab=invoices&new=1&client=${c.id}`)}>Invoice</Button>
          <Button variant="outline" onClick={() => setModal('edit')}><Pencil className="h-4 w-4" />Edit</Button>
        </div>
      </div>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={['overview', 'project', 'services', 'consultations', 'communications', 'tasks', 'quotes', 'invoices', 'payments', 'notes'].map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1) }))} />

      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Monthly recurring" value={formatMoney(computeMRR(svc), settings.currency)} />
            <Stat label="Outstanding" value={formatMoney(outstanding, settings.currency)} tone={outstanding ? 'red' : undefined} />
            <Stat label="Total paid" value={formatMoney(paid, settings.currency)} />
            <Stat label="Client since" value={fmtDay(c.acquired_on)} />
          </div>
          <Card title="Details">
            <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-3">
              {([['Contact', c.contact_name], ['Email', c.email], ['Phone', c.phone], ['Website', c.website], ['Address', c.address], ['Payment terms', c.payment_terms]] as [string, any][]).map(([k, v]) => <div key={k}><div className="text-[11px] uppercase text-zinc-400">{k}</div><div>{v || '—'}</div></div>)}
            </div>
            {c.contract_notes && <div className="mt-3"><div className="text-[11px] uppercase text-zinc-400">Contract</div><p className="whitespace-pre-wrap text-sm">{c.contract_notes}</p></div>}
            {c.hosting_notes && <div className="mt-3"><div className="text-[11px] uppercase text-zinc-400">Hosting</div><p className="whitespace-pre-wrap text-sm">{c.hosting_notes}</p></div>}
            {c.lead_id && <button className="mt-3 text-xs text-blue-600 hover:underline" onClick={() => nav(`/leads?id=${c.lead_id}`)}>View original lead</button>}
          </Card>
          <Card title="Open tasks"><TaskList tasks={tasks.filter((t) => t.client_id === id && t.status === 'open')} /></Card>
          <div className="flex justify-end">
            {c.archived_at ? <Button variant="outline" onClick={() => m.update('clients', c.id, { archived_at: null }, 'Restored')}>Restore</Button>
              : <Button variant="ghost" onClick={() => m.update('clients', c.id, { archived_at: nowIso(), status: c.status === 'active' ? 'inactive' : c.status }, 'Archived')}>Archive client</Button>}
          </div>
        </div>
      )}
      {tab === 'project' && <Projects client={c} projects={projects.filter((p) => p.client_id === id)} fromConsultation={params.get('fromConsultation')} consultations={consultations} />}
      {tab === 'services' && <Services client={c} services={svc} domains={domains.filter((d) => d.client_id === id)} />}
      {tab === 'consultations' && (
        <Card title="Consultations" actions={<Button size="sm" onClick={() => nav(`/ai?tab=consult&new=1&client=${id}`)}>New</Button>}>
          {consultations.filter((x) => x.client_id === id).length === 0 ? <p className="text-sm text-zinc-500">None.</p> : <ul className="space-y-1 text-sm">{consultations.filter((x) => x.client_id === id).map((x) => <li key={x.id}><button className="hover:underline" onClick={() => nav(`/ai?tab=consult&id=${x.id}`)}>{fmtDay(x.created_at)} — {x.data.business_name ?? 'Consultation'} <Badge>{x.status}</Badge></button></li>)}</ul>}
        </Card>
      )}
      {tab === 'communications' && <Card title="Communications" actions={<Button size="sm" onClick={() => setModal('email')}>Compose email</Button>}><ActivityTimeline items={commActs} /></Card>}
      {tab === 'tasks' && (
        <div className="space-y-4">
          <Card title="Open tasks" actions={<Button size="sm" onClick={() => setModal('task')}>Add task</Button>}><TaskList tasks={tasks.filter((t) => t.client_id === id && t.status === 'open')} /></Card>
          <Card title="Done">{(() => {
            const fin = tasks.filter((t) => t.client_id === id && t.status === 'done').sort((a, b) => ((a.completed_at ?? '') < (b.completed_at ?? '') ? 1 : -1))
            return fin.length === 0 ? <p className="text-sm text-zinc-500">Nothing finished yet.</p> : (
              <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">{fin.slice(0, 50).map((t) => <li key={t.id} className="flex items-center gap-2 py-1.5 text-zinc-500"><span className="flex-1 truncate line-through decoration-zinc-300">{t.title}</span><span className="text-xs">{t.completed_at ? fmtDay(dayOf(t.completed_at), 'MMM d') : ''}</span><Button size="sm" variant="ghost" onClick={() => m.update('tasks', t.id, { status: 'open', completed_at: null }, 'Reopened')}>Reopen</Button></li>)}</ul>
            )
          })()}</Card>
        </div>
      )}
      {tab === 'quotes' && <DocList kind="quotes" rows={quotes.filter((q) => q.client_id === id).map((q) => ({ id: q.id, number: q.number, title: q.title, date: q.issue_date, status: q.status, total: null }))} />}
      {tab === 'invoices' && <DocList kind="invoices" rows={inv.map((i) => ({ id: i.id, number: i.number, title: i.items[0]?.description ?? '', date: i.issue_date, status: invoiceStatus(i, payments), total: invoiceTotal(i) }))} />}
      {tab === 'payments' && (pays.length === 0 ? <Empty title="No payments recorded" /> : <Table><thead><tr>{['Date', 'Invoice', 'Method', 'Amount', 'Reference'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead><tbody>{pays.map((p) => <tr key={p.id}><td className={td}>{fmtDay(p.paid_on)}</td><td className={td}>{invoices.find((i) => i.id === p.invoice_id)?.number}</td><td className={td}>{p.method}</td><td className={td}>{formatMoney(p.amount_cents)}</td><td className={td}>{p.reference}</td></tr>)}</tbody></Table>)}
      {tab === 'notes' && <NotesTab client={c} />}

      {modal === 'edit' && <ClientForm open client={c} onClose={() => setModal(null)} />}
      {modal === 'task' && <TaskForm open defaults={{ client_id: c.id }} onClose={() => setModal(null)} />}
      {modal === 'email' && <EmailModal open clientId={c.id} onClose={() => setModal(null)} />}
    </div>
  )
}

function NotesTab({ client }: { client: Client }) {
  const m = useMut()
  const [n, setN] = useState(client.notes ?? '')
  return <Card title="Notes"><Textarea className="min-h-60" value={n} onChange={(e) => setN(e.target.value)} /><div className="mt-2 flex justify-end"><Button disabled={n === (client.notes ?? '')} onClick={() => m.update('clients', client.id, { notes: n }, 'Notes saved')}>Save</Button></div></Card>
}

function DocList({ kind, rows }: { kind: 'quotes' | 'invoices'; rows: { id: string; number: string; title: string; date: string; status: string; total: number | null }[] }) {
  const nav = useNavigate()
  if (!rows.length) return <Empty title={`No ${kind} yet`} />
  return <Table><thead><tr>{['Number', 'Title', 'Date', 'Status', 'Total'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r) => <tr key={r.id} className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => nav(`/finances?tab=${kind}&id=${r.id}`)}><td className={td + ' font-medium'}>{r.number}</td><td className={td}>{r.title}</td><td className={td}>{fmtDay(r.date)}</td><td className={td}><Badge>{r.status.replace('_', ' ')}</Badge></td><td className={td}>{r.total != null ? formatMoney(r.total) : ''}</td></tr>)}</tbody></Table>
}

// ---------------- Projects ----------------
function Projects({ client, projects, fromConsultation, consultations }: { client: Client; projects: Project[]; fromConsultation: string | null; consultations: { id: string; data: any }[] }) {
  const m = useMut()
  const create = async () => {
    const cons = consultations.find((c) => c.id === fromConsultation)
    await m.insert('projects', {
      client_id: client.id, consultation_id: cons?.id ?? null, title: `${client.business_name} website`, stage: 'Requirements',
      requirements: cons ? [cons.data.objectives, cons.data.custom_functionality, cons.data.notes].filter(Boolean).join('\n\n') : null,
      checklist: DEFAULT_CHECKLIST.map((label) => ({ label, done: false })),
    }, 'Project created')
  }
  useEffect(() => { if (fromConsultation && !projects.some((p) => p.consultation_id === fromConsultation)) create() }, [fromConsultation])
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button onClick={create}><Plus className="h-4 w-4" />New project</Button></div>
      {projects.length === 0 && <Empty title="No website project yet" />}
      {projects.map((p) => <ProjectCard key={p.id} p={p} />)}
    </div>
  )
}

const PROJECT_FIELDS = ['title', 'scope', 'price_cents', 'deadline', 'readdy_url', 'live_url', 'requirements', 'revision_notes', 'revision_terms', 'actual_hours', 'expenses_cents', 'launched_on'] as const
type ProjectFields = Pick<Project, (typeof PROJECT_FIELDS)[number]>
const projectFields = (p: Project): ProjectFields => Object.fromEntries(PROJECT_FIELDS.map((k) => [k, p[k] ?? null])) as ProjectFields

function ProjectCard({ p }: { p: Project }) {
  const m = useMut()
  const { settings } = useSettings()
  const saved = projectFields(p)
  const [f, setF] = useState<ProjectFields>(saved)
  const dirty = JSON.stringify(f) !== JSON.stringify(saved)
  // Pick up changes saved elsewhere (or by this card) unless there are unsaved edits here.
  useEffect(() => { if (!dirty) setF(projectFields(p)) }, [p.updated_at])
  // Warn before leaving the page with unsaved text edits.
  useLeaveGuard(dirty)
  const set = (k: keyof ProjectFields, v: any) => setF({ ...f, [k]: v === '' ? null : v })
  const done = p.checklist.filter((x) => x.done).length
  const idx = PROJECT_STAGES.indexOf(p.stage as any)
  // Stage and checklist save instantly, so they can't be lost.
  const setStage = async (stage: string) => {
    if (stage === p.stage) return
    const live = stage === 'Published' || stage === 'Maintenance'
    const launched_on = live ? (f.launched_on ?? today()) : f.launched_on
    await m.update('projects', p.id, { ...f, stage, launched_on }, `Stage: ${stage}`) // also keeps any unsaved edits
    setF({ ...f, launched_on })
    if (live && !['Published', 'Maintenance'].includes(p.stage)) {
      const notes = await launchProject(p, launched_on!)
      await m.invalidate('clients', 'client_services')
      if (notes.length) m.toast(`Launched — ${notes.join('; ')}`)
    }
  }
  const setChecklist = (checklist: Project['checklist']) => m.update('projects', p.id, { checklist })
  const net = (f.price_cents ?? 0) - (f.expenses_cents ?? 0)
  return (
    <Card title={<div className="flex items-center gap-2"><Input className="h-8 w-72 font-semibold" value={f.title} onChange={(e) => set('title', e.target.value)} /><Badge>{done}/{p.checklist.length} checklist</Badge></div>}
      actions={<div className="flex items-center gap-2">{dirty && <span className="text-xs text-amber-600">Unsaved changes</span>}<Button size="sm" variant="ghost" disabled={!dirty} onClick={() => setF(saved)}>Discard</Button><Button size="sm" disabled={!dirty} onClick={() => m.update('projects', p.id, f, 'Project saved')}>Save</Button></div>}>
      <div className="mb-4 flex flex-wrap gap-1">
        {PROJECT_STAGES.map((s, i) => (
          <button key={s} onClick={() => setStage(s)} className={`rounded-full px-2.5 py-1 text-xs ${i < idx ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : i === idx ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800'}`}>{s}</button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Approved development price"><MoneyInput value={f.price_cents} onChange={(v) => set('price_cents', v)} /></Field>
          <Field label="Deadline"><Input type="date" value={f.deadline ?? ''} onChange={(e) => set('deadline', e.target.value)} /></Field>
          <Field label="Site-builder project URL"><Input value={f.readdy_url ?? ''} onChange={(e) => set('readdy_url', e.target.value)} /></Field>
          <Field label="Published website URL"><div className="flex gap-1"><Input value={f.live_url ?? ''} onChange={(e) => set('live_url', e.target.value)} />{f.live_url && <a href={f.live_url} target="_blank" rel="noreferrer"><Button variant="ghost" size="icon"><ExternalLink className="h-4 w-4" /></Button></a>}</div></Field>
          <Field label="Actual hours"><Input type="number" min="0" step="0.25" value={f.actual_hours ?? ''} onChange={(e) => set('actual_hours', e.target.value === '' ? null : Number(e.target.value))} /></Field>
          <Field label="Direct expenses"><MoneyInput value={f.expenses_cents} onChange={(v) => set('expenses_cents', v)} /></Field>
          <Field label="Launch date"><Input type="date" value={f.launched_on ?? ''} onChange={(e) => set('launched_on', e.target.value)} /></Field>
          <Field label="Agreed revision terms"><Input value={f.revision_terms ?? ''} onChange={(e) => set('revision_terms', e.target.value)} placeholder="As negotiated" /></Field>
          {f.price_cents != null && (
            <p className="col-span-2 rounded-md bg-zinc-50 p-2 text-xs text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-300">
              Internal only: you keep {formatMoney(net, settings.currency)} after expenses{f.actual_hours ? <> — about <b>{formatMoney(Math.round(net / f.actual_hours), settings.currency)}/hour</b> over {f.actual_hours} h (your target: {formatMoney(settings.hourly_rate_cents, settings.currency)}/h)</> : '. Log your hours to see what you earned per hour.'}
            </p>
          )}
          <Field label="Agreed scope" className="col-span-2"><Textarea value={f.scope ?? ''} onChange={(e) => set('scope', e.target.value)} /></Field>
          <Field label="Requirements" className="col-span-2"><Textarea value={f.requirements ?? ''} onChange={(e) => set('requirements', e.target.value)} /></Field>
          <Field label="Revision notes" className="col-span-2"><Textarea value={f.revision_notes ?? ''} onChange={(e) => set('revision_notes', e.target.value)} /></Field>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase text-zinc-500">Completion checklist</h4>
          <div className="space-y-1.5">{p.checklist.map((x, i) => <Checkbox key={i} checked={x.done} onChange={(v) => setChecklist(p.checklist.map((y, j) => (j === i ? { ...y, done: v } : y)))} label={x.label} />)}</div>
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => { const l = prompt('Checklist item'); if (l) setChecklist([...p.checklist, { label: l, done: false }]) }}>+ Add item</Button>
          <p className="mt-3 text-[11px] text-zinc-500">Stage and checklist save as soon as you click. Marking the project Published sets the client active, starts any monthly plan that was waiting for launch, and adds the launch follow-up tasks.</p>
        </div>
      </div>
    </Card>
  )
}

// ---------------- Services & domains ----------------
function Services({ client, services, domains }: { client: Client; services: ClientService[]; domains: Domain[] }) {
  const { settings } = useSettings()
  const { rows: invoices } = useRows('invoices')
  const m = useMut()
  const [edit, setEdit] = useState<Partial<ClientService> | null>(null)
  const [dom, setDom] = useState<Partial<Domain> | null>(null)
  const saveSvc = async () => {
    if (!edit) return
    if (!edit.package_key || edit.monthly_price_cents == null || !edit.start_date) return m.toast('Package, price and start date are required', 'err')
    const row = { ...edit, client_id: client.id, name: edit.name || settings.packages.find((p) => p.key === edit.package_key)?.name || 'Custom' }
    if (edit.id) await m.update('client_services', edit.id, row, 'Service updated')
    else await m.insert('client_services', { ...row, next_billing_date: row.next_billing_date ?? row.start_date, status: 'active' }, 'Service added')
    setEdit(null)
  }
  const genInvoices = async (s: ClientService) => {
    const periods = duePeriods(s, invoices)
    if (!periods.length) return m.toast('No billing periods due yet')
    let n = 0
    for (const p of periods) if (await recurringInvoice(settings, s, client, p)) n++
    await m.invalidate('invoices', 'client_services'); m.toast(`${n} recurring invoice draft(s) created`)
  }
  return (
    <div className="space-y-4">
      <Card title="Recurring services" actions={<Button size="sm" onClick={() => setEdit({ package_key: 'essential', monthly_price_cents: settings.packages.find((p) => p.key === 'essential')?.monthly_cents ?? 0, inclusions: settings.packages.find((p) => p.key === 'essential')?.inclusions ?? [], billing_frequency: 'monthly', start_date: today() })}>Add service</Button>}>
        {services.length === 0 ? <p className="text-sm text-zinc-500">No recurring services. Clients don't need one.</p> : (
          <Table><thead><tr>{['Service', 'Price', 'Billing', 'Started', 'Next billing', 'Status', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{services.map((s) => (
              <tr key={s.id}>
                <td className={td}><b>{s.name}</b><div className="text-xs text-zinc-500">{s.inclusions.join(', ')}</div></td>
                <td className={td}>{formatMoney(s.monthly_price_cents)}/mo</td><td className={td}>{s.billing_frequency}</td><td className={td}>{fmtDay(s.start_date)}</td><td className={td}>{s.status === 'paused' && s.notes === LAUNCH_NOTE ? 'when the site goes live' : fmtDay(s.next_billing_date)}</td>
                <td className={td}>{s.status === 'paused' && s.notes === LAUNCH_NOTE ? <Badge color="blue">starts at launch</Badge> : <Badge color={s.status === 'active' ? 'green' : s.status === 'paused' ? 'amber' : 'red'}>{s.status}</Badge>}{s.cancelled_on && <div className="text-xs text-zinc-500">{fmtDay(s.cancelled_on)}</div>}</td>
                <td className={td + ' whitespace-nowrap'}>
                  <Button size="sm" variant="ghost" onClick={() => setEdit(s)}>Edit</Button>
                  {s.status === 'active' && <Button size="sm" variant="ghost" onClick={() => genInvoices(s)}>Bill due periods</Button>}
                  {s.status === 'active' && <Button size="sm" variant="ghost" onClick={() => m.update('client_services', s.id, { status: 'paused' }, 'Paused')}>Pause</Button>}
                  {s.status === 'paused' && <Button size="sm" variant="ghost" onClick={() => m.update('client_services', s.id, { status: 'active' }, 'Resumed')}>Resume</Button>}
                  {s.status !== 'cancelled' && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => confirm(`Cancel ${s.name}? Past invoices are kept.`) && m.update('client_services', s.id, { status: 'cancelled', cancelled_on: today() }, 'Cancelled')}>Cancel</Button>}
                </td>
              </tr>))}</tbody>
          </Table>
        )}
        <p className="mt-2 text-[11px] text-zinc-500">Upgrade/downgrade: cancel the old service and add the new one from the change date — historical pricing stays intact. Prices are snapshots: editing a package in Settings doesn't change existing services.</p>
      </Card>
      <Card title="Domains" actions={<Button size="sm" onClick={() => setDom({ ownership: 'client' })}>Add domain</Button>}>
        {domains.length === 0 ? <p className="text-sm text-zinc-500">No domains tracked. Domain charges are never added automatically.</p> : (
          <Table><thead><tr>{['Domain', 'Provider', 'Ownership', 'Renewal', 'Renewal cost', 'Billed to client', 'Responsibility', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{domains.map((d) => <tr key={d.id}><td className={td + ' font-medium'}>{d.domain}</td><td className={td}>{d.provider}</td><td className={td}>{d.ownership === 'agency' ? 'Agency-managed' : 'Customer-owned'}</td><td className={td + (d.renewal_date && d.renewal_date < today() ? ' text-red-600' : '')}>{fmtDay(d.renewal_date)}</td><td className={td}>{formatMoney(d.renewal_cost_cents)}</td><td className={td}>{formatMoney(d.billed_amount_cents)}</td><td className={td}>{d.responsibility}</td><td className={td}><Button size="sm" variant="ghost" onClick={() => setDom(d)}>Edit</Button></td></tr>)}</tbody>
          </Table>
        )}
      </Card>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? 'Edit service' : 'Add recurring service'} footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={saveSvc}>Save</Button></>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Package"><Select value={edit.package_key} onChange={(e) => { const p = settings.packages.find((x) => x.key === e.target.value); setEdit({ ...edit, package_key: e.target.value, name: p?.name, monthly_price_cents: p?.monthly_cents ?? edit.monthly_price_cents ?? 0, inclusions: p?.inclusions ?? [] }) }}>{settings.packages.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</Select></Field>
            <Field label="Name"><Input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Agreed price per month"><MoneyInput value={edit.monthly_price_cents} onChange={(v) => setEdit({ ...edit, monthly_price_cents: v ?? 0 })} /></Field>
            <Field label="Billing frequency"><Select value={edit.billing_frequency} onChange={(e) => setEdit({ ...edit, billing_frequency: e.target.value as any })}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="annual">Annual</option></Select></Field>
            <Field label="Start date"><Input type="date" value={edit.start_date ?? ''} onChange={(e) => setEdit({ ...edit, start_date: e.target.value })} /></Field>
            <Field label="Next billing date"><Input type="date" value={edit.next_billing_date ?? ''} onChange={(e) => setEdit({ ...edit, next_billing_date: e.target.value })} /></Field>
            <Field label="Minimum commitment (months)" hint="optional"><Input type="number" min="0" value={edit.commitment_months ?? ''} onChange={(e) => setEdit({ ...edit, commitment_months: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            <div />
            <Field label="Inclusions (one per line)" className="col-span-2"><Textarea value={(edit.inclusions ?? []).join('\n')} onChange={(e) => setEdit({ ...edit, inclusions: e.target.value.split('\n').filter((x) => x.trim()) })} /></Field>
            <Field label="Notes" className="col-span-2"><Textarea value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
      {dom && (
        <Modal open onClose={() => setDom(null)} title={dom.id ? 'Edit domain' : 'Add domain'} footer={<>{dom.id && <Button variant="danger" className="mr-auto" onClick={async () => { if (confirm('Remove this domain record?')) { await m.remove('domains', dom.id!); setDom(null) } }}>Delete</Button>}<Button variant="ghost" onClick={() => setDom(null)}>Cancel</Button><Button onClick={async () => { if (!dom.domain) return m.toast('Domain is required', 'err'); if (dom.id) await m.update('domains', dom.id, dom, 'Saved'); else await m.insert('domains', { ...dom, client_id: client.id }, 'Domain added'); setDom(null) }}>Save</Button></>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Domain *"><Input value={dom.domain ?? ''} onChange={(e) => setDom({ ...dom, domain: e.target.value.trim().toLowerCase() })} placeholder="example.com" /></Field>
            <Field label="Provider / registrar"><Input value={dom.provider ?? ''} onChange={(e) => setDom({ ...dom, provider: e.target.value })} /></Field>
            <Field label="Ownership"><Select value={dom.ownership} onChange={(e) => setDom({ ...dom, ownership: e.target.value as any })}><option value="client">Customer-owned</option><option value="agency">Agency-managed</option></Select></Field>
            <Field label="Renewal date"><Input type="date" value={dom.renewal_date ?? ''} onChange={(e) => setDom({ ...dom, renewal_date: e.target.value || null })} /></Field>
            <Field label="Renewal cost (my cost)"><MoneyInput value={dom.renewal_cost_cents} onChange={(v) => setDom({ ...dom, renewal_cost_cents: v })} /></Field>
            <Field label="Amount billed to client"><MoneyInput value={dom.billed_amount_cents} onChange={(v) => setDom({ ...dom, billed_amount_cents: v })} /></Field>
            <Field label="Renewal responsibility" className="col-span-2"><Input value={dom.responsibility ?? ''} onChange={(e) => setDom({ ...dom, responsibility: e.target.value })} placeholder="e.g. Client renews; I remind them 30 days before" /></Field>
            <Field label="Notes" className="col-span-2"><Textarea value={dom.notes ?? ''} onChange={(e) => setDom({ ...dom, notes: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  )
}

export function useClientName() { const { rows } = useRows('clients'); return useMemo(() => new Map(rows.map((c) => [c.id, c.business_name])), [rows]) }
