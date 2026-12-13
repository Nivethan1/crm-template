import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Upload, Download, Plus, Columns3, ArrowUpDown } from 'lucide-react'
import { Badge, Button, Empty, Input, PageHeader, Select, Spinner, Table, th, td, Checkbox, Modal } from '@/components/ui'
import { LeadForm } from '@/components/forms'
import { LeadDetail, ScoreBadge, priorityColor, condLabel } from '@/components/LeadDetail'
import { ImportDialog } from '@/components/ImportDialog'
import { useMut, useRows, useSettings } from '@/lib/hooks'
import { scoreLead, findDuplicates, mergeLeadFields, callsByLead } from '@/lib/leads'
import { exportRows } from '@/lib/spreadsheet'
import { WEBSITE_CONDITIONS } from '@/lib/catalog'
import { formatMoney } from '@/lib/money'
import { fmtDay, nowIso, today } from '@/lib/dates'
import type { Lead } from '@/lib/types'
import { db } from '@/lib/db'
import { canEmailLead } from '@/lib/automation'

const COLUMNS = [
  { key: 'score', label: 'Score' }, { key: 'industry', label: 'Industry' }, { key: 'location', label: 'Location' }, { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' }, { key: 'website_condition', label: 'Website' }, { key: 'stage', label: 'Stage' }, { key: 'priority', label: 'Priority' },
  { key: 'contact_name', label: 'Contact' }, { key: 'last_contacted_at', label: 'Last contact' }, { key: 'next_follow_up', label: 'Follow-up' },
  { key: 'estimated_value_cents', label: 'Est. value' }, { key: 'source', label: 'Source' }, { key: 'tags', label: 'Tags' }, { key: 'created_at', label: 'Added' },
]
const DEFAULT_COLS = ['score', 'industry', 'location', 'phone', 'website_condition', 'stage', 'priority', 'next_follow_up']
const QUICK = [{ key: 'due', label: 'Follow-up due' }, { key: 'never', label: 'Never contacted' }, { key: 'email', label: 'Can email' }, { key: 'nophone', label: 'No phone' }] as const
type View = { q: string; stage: string; cond: string; prio: string; industry: string; view: 'active' | 'archived' | 'all'; sort: { k: string; dir: 1 | -1 }; quick: string }
const VIEW_DEFAULT: View = { q: '', stage: '', cond: '', prio: '', industry: '', view: 'active', sort: { k: 'score', dir: -1 }, quick: '' }
const digits = (v?: string | null) => (v ?? '').replace(/\D/g, '')

export default function Leads() {
  const { rows: leads, loading } = useRows('leads')
  const { settings } = useSettings()
  const m = useMut()
  const [params, setParams] = useSearchParams()
  const openId = params.get('id')
  // Filters, search and sort are remembered between visits.
  const [v, setV] = useState<View>(() => { try { return { ...VIEW_DEFAULT, ...JSON.parse(localStorage.getItem('wcrm:lead-view') ?? '{}') } } catch { return VIEW_DEFAULT } })
  useEffect(() => { localStorage.setItem('wcrm:lead-view', JSON.stringify(v)) }, [v])
  const { q, stage, cond, prio, industry, view, sort, quick } = v
  const upd = (p: Partial<View>) => setV((x) => ({ ...x, ...p }))
  const setQ = (q: string) => upd({ q }), setStage = (stage: string) => upd({ stage }), setCond = (cond: string) => upd({ cond }), setPrio = (prio: string) => upd({ prio }), setIndustry = (industry: string) => upd({ industry }), setView = (view: View['view']) => upd({ view })
  const setSort = (f: (s: View['sort']) => View['sort']) => setV((x) => ({ ...x, sort: f(x.sort) }))
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [cols, setCols] = useState<string[]>(() => JSON.parse(localStorage.getItem('wcrm:lead-cols') ?? 'null') ?? DEFAULT_COLS)
  const [modal, setModal] = useState<null | 'new' | 'import' | 'cols' | 'dups'>(null)
  const [limit, setLimit] = useState(200)

  const { rows: acts } = useRows('activities')
  const calls = useMemo(() => callsByLead(acts), [acts])
  const scored = useMemo(() => leads.map((l) => ({ l, score: scoreLead(l, settings.scoring, calls.get(l.id)).total })), [leads, settings.scoring, calls])
  const industries = useMemo(() => Array.from(new Set(leads.map((l) => l.industry).filter(Boolean) as string[])).sort(), [leads])
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase(), qd = digits(s), t0 = today()
    const quickOk = (l: Lead) => !quick || (quick === 'due' ? !!l.next_follow_up && l.next_follow_up <= t0 : quick === 'never' ? !l.last_contacted_at : quick === 'email' ? canEmailLead(l) : !l.phone)
    return scored.filter(({ l }) => quickOk(l) &&
      (view === 'all' || (view === 'archived' ? !!l.archived_at : !l.archived_at)) &&
      (!stage || l.stage === stage) && (!cond || l.website_condition === cond) && (!prio || l.priority === prio) && (!industry || l.industry === industry) &&
      (!s || [l.business_name, l.contact_name, l.phone, l.email, l.website, l.location, l.industry, l.notes, ...(l.tags ?? [])].some((v) => v?.toLowerCase().includes(s)) || (qd.length >= 4 && digits(l.phone).includes(qd))),
    ).sort((a, b) => {
      const av: any = sort.k === 'score' ? a.score : (a.l as any)[sort.k] ?? ''
      const bv: any = sort.k === 'score' ? b.score : (b.l as any)[sort.k] ?? ''
      const ae = av === '' || av == null, be = bv === '' || bv == null
      if (ae !== be) return ae ? 1 : -1 // blanks always last
      return (av > bv ? 1 : av < bv ? -1 : 0) * sort.dir
    })
  }, [scored, q, stage, cond, prio, industry, view, sort, quick])
  // A selection only ever covers leads you can see: changing filters clears it.
  useEffect(() => { setSel(new Set()) }, [q, stage, cond, prio, industry, view, quick])

  const toggleSort = (k: string) => setSort((s) => (s.k === k ? { k, dir: (s.dir * -1) as 1 | -1 } : { k, dir: 1 }))
  const allSel = filtered.length > 0 && filtered.slice(0, limit).every(({ l }) => sel.has(l.id))
  const bulk = async (patch: Partial<Lead>, label: string) => {
    for (const id of sel) {
      const before = leads.find((x) => x.id === id)
      await db.update('leads', id, patch)
      if (patch.stage && before && before.stage !== patch.stage) await db.insert('activities', { kind: 'stage_change', lead_id: id, subject: `${before.stage} → ${patch.stage}`, occurred_at: nowIso() })
    }
    await m.invalidate('leads', 'activities'); m.toast(`${label}: ${sel.size} leads`); setSel(new Set())
  }
  const bulkDelete = async () => {
    if (!confirm(`Permanently delete ${sel.size} leads and their calls/tasks/demos? This cannot be undone. Consider archiving instead.`)) return
    for (const id of sel) await db.remove('leads', id)
    await m.invalidate('leads', 'activities', 'tasks', 'demos'); m.toast(`Deleted ${sel.size} leads`); setSel(new Set())
  }
  const doExport = (format: 'csv' | 'xlsx') => {
    const rows = filtered.map(({ l, score }) => ({
      'Business Name': l.business_name, Industry: l.industry, Location: l.location, Address: l.address, Phone: l.phone, Email: l.email, Website: l.website,
      'Website Condition': condLabel(l.website_condition), Stage: l.stage, Priority: l.priority, Score: score, 'Contact Person': l.contact_name,
      'Google Rating': l.google_rating, Reviews: l.review_count, Source: l.source, 'Last Contacted': l.last_contacted_at, 'Next Follow-up': l.next_follow_up,
      'Estimated Value': l.estimated_value_cents != null ? l.estimated_value_cents / 100 : '', Notes: l.notes, Tags: l.tags.join(', '),
      'Do Not Contact': l.do_not_contact ? 'yes' : '', Unsubscribed: l.unsubscribed ? 'yes' : '', 'Contact Basis': l.consent_basis, Added: l.created_at,
    }))
    exportRows(rows, `leads-${today()}`, format, 'Leads')
  }
  const inline = async (l: Lead, k: keyof Lead, v: any) => {
    await m.update('leads', l.id, { [k]: v } as any)
    if (k === 'stage' && v !== l.stage) await m.logActivity({ kind: 'stage_change', lead_id: l.id, subject: `${l.stage} → ${v}` })
  }

  const cell = (l: Lead, score: number, k: string) => {
    switch (k) {
      case 'score': return <ScoreBadge lead={l} />
      case 'website_condition': return <Select className="h-7 w-36 border-transparent bg-transparent text-xs hover:border-zinc-200" value={l.website_condition} onClick={(e) => e.stopPropagation()} onChange={(e) => inline(l, 'website_condition', e.target.value)}>{WEBSITE_CONDITIONS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
      case 'stage': return <Select className="h-7 w-40 border-transparent bg-transparent text-xs hover:border-zinc-200" value={l.stage} onClick={(e) => e.stopPropagation()} onChange={(e) => { if (['Closed Won', 'Closed Lost'].includes(e.target.value)) { setParams({ id: l.id, close: e.target.value === 'Closed Won' ? 'won' : 'lost' }); return } inline(l, 'stage', e.target.value) }}>{settings.stages.map((s) => <option key={s}>{s}</option>)}</Select>
      case 'priority': return <Badge color={priorityColor(l.priority)}>{l.priority}</Badge>
      case 'phone': return l.phone ? <a href={`tel:${l.phone}`} onClick={(e) => e.stopPropagation()} className="whitespace-nowrap hover:underline">{l.phone}</a> : '—'
      case 'last_contacted_at': return fmtDay(l.last_contacted_at, 'MMM d')
      case 'created_at': return fmtDay(l.created_at, 'MMM d')
      case 'next_follow_up': return l.next_follow_up ? <span className={l.next_follow_up < today() ? 'text-red-600' : ''}>{fmtDay(l.next_follow_up, 'MMM d')}</span> : '—'
      case 'estimated_value_cents': return formatMoney(l.estimated_value_cents, settings.currency, { whole: true })
      case 'tags': return <div className="flex gap-1">{l.tags.slice(0, 3).map((t) => <Badge key={t}>{t}</Badge>)}</div>
      default: return (l as any)[k] ?? '—'
    }
    void score
  }

  return (
    <div>
      <PageHeader title="Leads" sub={`${filtered.length} of ${leads.length} leads`}>
        <Button variant="outline" onClick={() => setModal('dups')}>Find duplicates</Button>
        <Button variant="outline" onClick={() => setModal('import')}><Upload className="h-4 w-4" />Import</Button>
        <div className="flex"><Button variant="outline" className="rounded-r-none" onClick={() => doExport('csv')}><Download className="h-4 w-4" />CSV</Button><Button variant="outline" className="-ml-px rounded-l-none" onClick={() => doExport('xlsx')}>XLSX</Button></div>
        <Button onClick={() => setModal('new')}><Plus className="h-4 w-4" />New lead</Button>
      </PageHeader>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input className="w-64" placeholder="Search name, phone, email, notes…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="w-44" value={stage} onChange={(e) => setStage(e.target.value)}><option value="">All stages</option>{settings.stages.map((s) => <option key={s}>{s}</option>)}</Select>
        <Select className="w-40" value={cond} onChange={(e) => setCond(e.target.value)}><option value="">Any website</option>{WEBSITE_CONDITIONS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
        <Select className="w-32" value={prio} onChange={(e) => setPrio(e.target.value)}><option value="">Any priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></Select>
        <Select className="w-40" value={industry} onChange={(e) => setIndustry(e.target.value)}><option value="">All industries</option>{industries.map((i) => <option key={i}>{i}</option>)}</Select>
        <Select className="w-32" value={view} onChange={(e) => setView(e.target.value as View['view'])}><option value="active">Active</option><option value="archived">Archived</option><option value="all">All</option></Select>
        <Button variant="ghost" size="sm" onClick={() => setModal('cols')}><Columns3 className="h-4 w-4" />Columns</Button>
        {(q || stage || cond || prio || industry || quick || view !== 'active') && <Button variant="ghost" size="sm" onClick={() => setV({ ...VIEW_DEFAULT, sort })}>Clear filters</Button>}
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5">{QUICK.map((x) => <button key={x.key} onClick={() => upd({ quick: quick === x.key ? '' : x.key })} className={`rounded-full px-3 py-1 text-xs ${quick === x.key ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'}`}>{x.label}</button>)}</div>

      {sel.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900">
          <span>{sel.size} selected</span>
          <Select className="h-7 w-44 text-xs text-zinc-900" value="" onChange={(e) => e.target.value && bulk({ stage: e.target.value }, 'Stage updated')}><option value="">Set stage…</option>{settings.stages.filter((s) => !s.startsWith('Closed')).map((s) => <option key={s}>{s}</option>)}</Select>
          <Select className="h-7 w-36 text-xs text-zinc-900" value="" onChange={(e) => e.target.value && bulk({ priority: e.target.value as any }, 'Priority updated')}><option value="">Set priority…</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></Select>
          <Button size="sm" variant="secondary" onClick={() => { const t = prompt('Tag to add'); if (t) (async () => { for (const id of sel) { const l = leads.find((x) => x.id === id)!; await db.update('leads', id, { tags: Array.from(new Set([...l.tags, t.trim()])) }) } await m.invalidate('leads'); setSel(new Set()) })() }}>Add tag</Button>
          <Button size="sm" variant="secondary" onClick={() => bulk({ archived_at: view === 'archived' ? null : nowIso() }, view === 'archived' ? 'Restored' : 'Archived')}>{view === 'archived' ? 'Restore' : 'Archive'}</Button>
          <Button size="sm" variant="danger" onClick={bulkDelete}>Delete</Button>
          <button className="ml-auto text-xs underline" onClick={() => setSel(new Set())}>Clear</button>
        </div>
      )}

      {loading ? <Spinner /> : leads.length === 0 ? (
        <Empty title="No leads yet" action={<div className="flex gap-2"><Button onClick={() => setModal('new')}>Add a lead</Button><Button variant="outline" onClick={() => setModal('import')}>Import spreadsheet</Button></div>}>Import your existing prospect spreadsheet or add businesses you find on Google Maps.</Empty>
      ) : filtered.length === 0 ? <Empty title="No leads match these filters" /> : (
        <Table>
          <thead>
            <tr>
              <th className={th + ' w-8'}><input type="checkbox" className="accent-zinc-900" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(filtered.slice(0, limit).map(({ l }) => l.id)))} aria-label="Select all" /></th>
              <th className={th}><button className="flex items-center gap-1" onClick={() => toggleSort('business_name')}>Business<ArrowUpDown className="h-3 w-3" /></button></th>
              {COLUMNS.filter((c) => cols.includes(c.key)).map((c) => <th key={c.key} className={th}><button className="flex items-center gap-1" onClick={() => toggleSort(c.key)}>{c.label}<ArrowUpDown className="h-3 w-3" /></button></th>)}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, limit).map(({ l, score }) => (
              <tr key={l.id} className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => setParams({ id: l.id })}>
                <td className={td} onClick={(e) => e.stopPropagation()}><input type="checkbox" className="accent-zinc-900" checked={sel.has(l.id)} onChange={() => { const s = new Set(sel); if (s.has(l.id)) s.delete(l.id); else s.add(l.id); setSel(s) }} aria-label={`Select ${l.business_name}`} /></td>
                <td className={td + ' font-medium'}>
                  <div className="flex items-center gap-1.5">{l.business_name}{l.do_not_contact && <Badge color="red">DNC</Badge>}{l.client_id && <Badge color="green">Client</Badge>}</div>
                  {l.contact_name && !cols.includes('contact_name') && <div className="text-xs font-normal text-zinc-500">{l.contact_name}</div>}
                </td>
                {COLUMNS.filter((c) => cols.includes(c.key)).map((c) => <td key={c.key} className={td}>{cell(l, score, c.key)}</td>)}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {filtered.length > limit && <div className="mt-3 text-center"><Button variant="outline" onClick={() => setLimit(limit + 300)}>Show more ({filtered.length - limit} remaining)</Button></div>}

      {openId && <LeadDetail key={openId + (params.get('close') ?? '')} leadId={openId} initialTab={params.get('tab') ?? 'overview'} initialModal={params.get('close') === 'won' ? 'won' : params.get('close') === 'lost' ? 'lost' : null} onClose={() => setParams({})} />}
      {modal === 'new' && <LeadForm open onClose={() => setModal(null)} onSaved={(l) => setParams({ id: l.id })} />}
      {modal === 'import' && <ImportDialog open onClose={() => setModal(null)} />}
      {modal === 'cols' && (
        <Modal open onClose={() => setModal(null)} title="Visible columns" footer={<Button onClick={() => { localStorage.setItem('wcrm:lead-cols', JSON.stringify(cols)); setModal(null) }}>Done</Button>}>
          <div className="grid grid-cols-2 gap-2">{COLUMNS.map((c) => <Checkbox key={c.key} checked={cols.includes(c.key)} onChange={(v) => setCols(v ? [...cols, c.key] : cols.filter((x) => x !== c.key))} label={c.label} />)}</div>
        </Modal>
      )}
      {modal === 'dups' && <DuplicateFinder leads={leads.filter((l) => !l.archived_at)} onClose={() => setModal(null)} />}
    </div>
  )
}

function DuplicateFinder({ leads, onClose }: { leads: Lead[]; onClose: () => void }) {
  const m = useMut()
  const groups = useMemo(() => {
    const seen = new Set<string>()
    const out: { a: Lead; b: Lead; reasons: string[] }[] = []
    leads.forEach((a, i) => {
      for (const d of findDuplicates(a, leads.slice(i + 1))) {
        const k = [a.id, d.lead.id].sort().join()
        if (!seen.has(k)) { seen.add(k); out.push({ a, b: d.lead, reasons: d.reasons }) }
      }
    })
    return out
  }, [leads])
  const merge = async (keep: Lead, drop: Lead) => {
    if (drop.client_id) return m.toast('That one is already a client — keep it instead', 'err')
    if (!confirm(`Merge "${drop.business_name}" into "${keep.business_name}"? Empty fields are filled from the duplicate, its activities/tasks/demos are moved, then the duplicate is archived.`)) return
    const patch = mergeLeadFields(keep, drop)
    if (Object.keys(patch).length) await db.update('leads', keep.id, patch)
    for (const t of ['activities', 'tasks', 'demos', 'consultations', 'quotes', 'pricing_records'] as const)
      for (const r of (await db.list(t)).filter((r: any) => r.lead_id === drop.id)) await db.update(t, r.id, { lead_id: keep.id } as any)
    await db.update('leads', drop.id, { archived_at: nowIso(), notes: `${drop.notes ?? ''}\n[Merged into ${keep.business_name}]`.trim() })
    await m.invalidate('leads', 'activities', 'tasks', 'demos', 'consultations', 'quotes', 'pricing_records'); m.toast('Merged')
  }
  return (
    <Modal open onClose={onClose} wide title={`Potential duplicates (${groups.length})`}>
      {groups.length === 0 ? <Empty title="No duplicates found" /> : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {groups.map(({ a, b, reasons }) => (
            <li key={a.id + b.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <span className="font-medium">{a.business_name}</span><span className="text-zinc-400">↔</span><span className="font-medium">{b.business_name}</span>
              <Badge color="amber">{reasons.join(', ')}</Badge>
              {a.client_id && b.client_id ? <span className="ml-auto text-xs text-zinc-500">Both are clients — tidy these up by hand</span> : (
                <div className="ml-auto flex gap-1">{!b.client_id && <Button size="sm" variant="outline" onClick={() => merge(a, b)}>Keep first{a.client_id ? ' (client)' : ''}</Button>}{!a.client_id && <Button size="sm" variant="outline" onClick={() => merge(b, a)}>Keep second{b.client_id ? ' (client)' : ''}</Button>}</div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
