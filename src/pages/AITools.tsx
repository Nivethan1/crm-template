import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { Badge, Button, Card, Checkbox, CopyButton, Empty, Field, Input, MoneyInput, PageHeader, Select, Tabs, Textarea, Table, th, td } from '@/components/ui'
import { EntityPicker, splitEntity, joinEntity } from '@/components/forms'
import { PricingPanel } from '@/components/PricingPanel'
import { EmailComposer } from '@/components/EmailComposer'
import { useMut, useRows, useSettings, useLookup } from '@/lib/hooks'
import type { Consultation, ConsultationData } from '@/lib/types'
import { BUILD_TYPES, FEATURES, COMMERCE, OPTIMIZATION, PAGE_OPTIONS, labelOf } from '@/lib/catalog'
import { buildReaddyPromptWithinLimit, readdyPurpose, READDY_HARD_LIMIT, READDY_TARGET } from '@/lib/generators'
import { fmtDay, today } from '@/lib/dates'
import { identifyCategory } from '@/lib/pricing'
import { prefillConsultation, isEmptyConsultation, stageAfterConsultation } from '@/lib/consultations'
import { useLeaveGuard } from '@/lib/leave'

export default function AITools() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'consult'
  return (
    <div>
      <PageHeader title="Consultations" sub="Capture requirements, price the project, and build a prompt for your AI site builder — all from built-in rules and templates (no AI cost)." />
      <Tabs className="mb-4" value={tab} onChange={(t) => setParams({ tab: t })} tabs={[
        { key: 'consult', label: 'Consultations & pricing' }, { key: 'readdy', label: 'Site-builder prompt' }, { key: 'email', label: 'Email generator' }, { key: 'history', label: 'Saved content' },
      ]} />
      {tab === 'consult' && <Consultations />}
      {tab === 'readdy' && <ReaddyGenerator />}
      {tab === 'email' && <Card><EmailComposer /></Card>}
      {tab === 'history' && <History />}
    </div>
  )
}

// ---------------- Consultations ----------------
function Consultations() {
  const [params, setParams] = useSearchParams()
  const { rows, loading } = useRows('consultations')
  const { nameOf, lead: getLead, client: getClient } = useLookup()
  const { settings } = useSettings()
  const m = useMut()
  const id = params.get('id')
  const [q, setQ] = useState('')
  const [onlyOpen, setOnlyOpen] = useState(false)
  const creating = useRef(false)
  const isNew = params.get('new') === '1'
  useEffect(() => {
    if (!isNew || loading || creating.current) return
    creating.current = true
    const lead = params.get('lead'), client = params.get('client')
    ;(async () => {
      // Copy the business details in now, so a new consultation opens already saved (not "unsaved").
      const data = prefillConsultation({}, getLead(lead), getClient(client))
      const c = await m.insert('consultations', { lead_id: lead, client_id: client, status: 'draft', data })
      creating.current = false
      setParams({ tab: 'consult', id: c.id }, { replace: true })
    })()
  }, [isNew, loading])
  const current = rows.find((c) => c.id === id)
  if (current) return <ConsultationBuilder key={current.id} c={current} onBack={() => setParams({ tab: 'consult' })} />
  const catLabel = (d: Consultation['data']) => isEmptyConsultation(d) ? '—' : (() => { const k = identifyCategory(d).key; return settings.benchmarks.find((b) => b.key === k)?.label ?? k })()
  const s = q.trim().toLowerCase()
  const list = [...rows].reverse().filter((c) => (!onlyOpen || c.status !== 'complete') && (!s || [c.data.business_name, nameOf(c.lead_id, c.client_id), c.data.industry, c.data.location].some((v) => v?.toLowerCase().includes(s))))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {rows.length > 0 && <><Input className="w-64" placeholder="Search business, industry, location…" value={q} onChange={(e) => setQ(e.target.value)} /><Checkbox checked={onlyOpen} onChange={setOnlyOpen} label="Only incomplete" /></>}
        <Button className="ml-auto" onClick={() => setParams({ tab: 'consult', new: '1' })}>New consultation</Button>
      </div>
      {rows.length === 0 ? <Empty title="No consultations yet">Use during or after a meeting to capture requirements, then get a pricing recommendation, quote and site-builder prompt.</Empty> : (
        <Table><thead><tr>{['Date', 'Business', 'Linked to', 'Category', 'Status', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{list.length === 0 && <tr><td className={td + ' text-zinc-500'} colSpan={6}>No consultations match.</td></tr>}{list.map((c) => (
            <tr key={c.id} className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => setParams({ tab: 'consult', id: c.id })}>
              <td className={td}>{fmtDay(c.created_at)}</td><td className={td + ' font-medium'}>{c.data.business_name || nameOf(c.lead_id, c.client_id) || 'Untitled'}</td>
              <td className={td + ' text-xs text-zinc-500'}>{c.client_id ? `Client: ${nameOf(null, c.client_id)}` : c.lead_id ? `Lead: ${nameOf(c.lead_id, null)}` : '—'}</td>
              <td className={td}>{catLabel(c.data)}</td><td className={td}><Badge color={c.status === 'complete' ? 'green' : 'amber'}>{c.status}</Badge></td>
              <td className={td}><Button size="sm" variant="ghost" onClick={async (e) => { e.stopPropagation(); if (confirm('Delete this consultation?')) await m.remove('consultations', c.id, 'Deleted') }}>Delete</Button></td>
            </tr>))}</tbody>
        </Table>
      )}
    </div>
  )
}

function Multi({ title, defs, value, onChange }: { title: string; defs: { key: string; label: string; backend?: boolean; thirdParty?: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div>
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</h4>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {defs.map((d) => <Checkbox key={d.key} checked={value.includes(d.key)} onChange={(c) => onChange(c ? [...value, d.key] : value.filter((x) => x !== d.key))}
          label={<span>{d.label}{d.backend && <Badge className="ml-1" color="red">custom backend</Badge>}{d.thirdParty && !d.backend && <Badge className="ml-1" color="blue">3rd-party</Badge>}</span>} />)}
      </div>
    </div>
  )
}

function Section({ id, title, children, open, toggle }: { id: string; title: string; children: React.ReactNode; open: string[]; toggle: (s: string) => void }) {
  return (
    <Card className="overflow-hidden" title={<button className="w-full text-left" onClick={() => toggle(id)}>{open.includes(id) ? '▾' : '▸'} {title}</button>}>
      {open.includes(id) ? children : <p className="text-xs text-zinc-500">Collapsed — click to expand.</p>}
    </Card>
  )
}

function ConsultationBuilder({ c, onBack }: { c: Consultation; onBack: () => void }) {
  const { lead: getLead, client: getClient } = useLookup()
  const { settings } = useSettings()
  const m = useMut()
  const nav = useNavigate()
  const firstLink = useRef(true)
  const [d, setD] = useState<ConsultationData>(c.data)
  const [entity, setEntity] = useState(joinEntity(c.lead_id, c.client_id))
  const [section, setSection] = useState<string[]>(['business', 'website'])
  const dirty = JSON.stringify(d) !== JSON.stringify(c.data) || entity !== joinEntity(c.lead_id, c.client_id)
  const set = <K extends keyof ConsultationData>(k: K, v: ConsultationData[K]) => setD((x) => ({ ...x, [k]: v }))

  // Copy details from a lead/client when you link one (new consultations are prefilled when created).
  useEffect(() => {
    if (firstLink.current) { firstLink.current = false; return }
    const { lead_id, client_id } = splitEntity(entity)
    setD((x) => prefillConsultation(x, getLead(lead_id), getClient(client_id)))
  }, [entity])
  useLeaveGuard(dirty)

  const save = async (status?: 'draft' | 'complete') => {
    const link = splitEntity(entity)
    await m.update('consultations', c.id, { data: d, status: status ?? c.status, ...link }, status === 'complete' ? 'Consultation completed' : 'Saved')
    // First time it's marked complete: note it on the lead and move the lead past "Consultation Scheduled".
    const lead = getLead(link.lead_id)
    if (status === 'complete' && c.status !== 'complete' && lead) {
      await m.logActivity({ kind: 'meeting', lead_id: lead.id, subject: 'Consultation held', body: d.objectives || null }, lead)
      const next = lead.client_id ? null : stageAfterConsultation(settings.stages, lead.stage)
      if (next) { await m.update('leads', lead.id, { stage: next }); await m.logActivity({ kind: 'stage_change', lead_id: lead.id, subject: `${lead.stage} → ${next}` }) }
    }
  }
  const back = async () => {
    if (dirty && !confirm('Discard unsaved changes?')) return
    // Nothing was captured: don't leave an empty draft behind.
    if (c.status === 'draft' && isEmptyConsultation(c.data) && isEmptyConsultation(d)) await m.remove('consultations', c.id)
    onBack()
  }
  const toggle = (s: string) => setSection(section.includes(s) ? section.filter((x) => x !== s) : [...section, s])
  const txt = (k: keyof ConsultationData, label: string, area = false, cls = '') => <Field label={label} className={cls}>{area ? <Textarea value={(d[k] as string) ?? ''} onChange={(e) => set(k, e.target.value as any)} /> : <Input value={(d[k] as string) ?? ''} onChange={(e) => set(k, e.target.value as any)} />}</Field>
  const pages = d.pages ?? []
  const commerceOn = (d.commerce ?? []).length > 0 || section.includes('commerce')
  const bookingSel = (d.features ?? []).some((f) => f === 'booking' || f === 'reservations')

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={back}>← All consultations</Button>
        <h2 className="text-lg font-semibold">{d.business_name || 'New consultation'}</h2>
        <Badge color={c.status === 'complete' ? 'green' : 'amber'}>{c.status}</Badge>
        {dirty && <Badge color="red">unsaved</Badge>}
        <div className="ml-auto flex gap-2"><Button variant="outline" onClick={() => save('draft')}>Save draft</Button><Button onClick={() => save('complete')}>Save & mark complete</Button></div>
      </div>

      <Section open={section} toggle={toggle} id="business" title="Business information">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Field label="Linked lead or client"><EntityPicker value={entity} onChange={setEntity} /></Field>
          {txt('business_name', 'Business name')}{txt('contact_name', 'Contact person')}
          {txt('industry', 'Industry')}{txt('location', 'Location')}{txt('existing_website', 'Existing website')}
          {txt('contact_phone', 'Phone for website')}{txt('contact_email', 'Email for website')}{txt('business_hours', 'Business hours')}
          <Field label="Customer budget (if disclosed)"><MoneyInput value={d.budget_cents} onChange={(v) => set('budget_cents', v)} /></Field>
          <Field label="Desired launch date"><Input type="date" value={d.launch_date ?? ''} onChange={(e) => set('launch_date', e.target.value)} /></Field>
          <Field label="Monthly services interest"><Select value={d.wants_monthly ?? 'unknown'} onChange={(e) => set('wants_monthly', e.target.value as any)}><option value="unknown">Unknown</option><option value="yes">Yes</option><option value="maybe">Maybe</option><option value="no">No</option></Select></Field>
          {txt('services_offered', 'Services they offer', true, 'md:col-span-3')}
          {txt('challenges', 'Current business challenges', true)}{txt('objectives', 'Website objectives', true)}{txt('target_customers', 'Target customers', true)}
        </div>
      </Section>

      <Section open={section} toggle={toggle} id="website" title="Website & pages">
        <div className="space-y-4">
          <Multi title="Development type" defs={BUILD_TYPES} value={d.build_type ?? []} onChange={(v) => set('build_type', v)} />
          <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Pages <span className="font-normal normal-case">({pages.reduce((a, p) => a + p.qty, 0)} total)</span></h4>
            <div className="flex flex-wrap gap-1.5">
              {PAGE_OPTIONS.map((p) => {
                const on = pages.find((x) => x.name === p)
                return <button key={p} onClick={() => set('pages', on ? pages.filter((x) => x.name !== p) : [...pages, { name: p, qty: 1 }])} className={`rounded-full border px-2.5 py-1 text-xs ${on ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900' : 'border-zinc-200 dark:border-zinc-700'}`}>{p}</button>
              })}
            </div>
            {pages.length > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
                {pages.map((p, i) => (
                  <div key={i} className="flex items-center gap-1">
                    <Input className="h-8 text-xs" value={p.name} onChange={(e) => set('pages', pages.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                    <Input className="h-8 w-16 text-xs" type="number" min="1" value={p.qty} onChange={(e) => set('pages', pages.map((x, j) => (j === i ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x)))} />
                    <button className="text-xs text-zinc-400" onClick={() => set('pages', pages.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
                  </div>
                ))}
              </div>
            )}
            <Button size="sm" variant="ghost" className="mt-1" onClick={() => set('pages', [...pages, { name: 'Custom page', qty: 1 }])}>+ Custom page</Button>
          </div>
          {txt('design_preferences', 'Design preferences', true)}
          {txt('colors', 'Brand colors')}
        </div>
      </Section>

      <Section open={section} toggle={toggle} id="features" title="Functionality">
        <div className="space-y-3">
          <Multi title="Features" defs={FEATURES} value={d.features ?? []} onChange={(v) => set('features', v)} />
          {bookingSel && <Field label="Booking system" className="max-w-sm"><Select value={d.booking_mode ?? 'unknown'} onChange={(e) => set('booking_mode', e.target.value as any)}><option value="unknown">Not decided</option><option value="third_party">Existing third-party tool (embed/link)</option><option value="custom">Custom booking system</option></Select></Field>}
          {!commerceOn && <Button size="sm" variant="outline" onClick={() => toggle('commerce')}>+ E-commerce / marketplace requirements</Button>}
        </div>
      </Section>

      {commerceOn && (
        <Section open={section} toggle={toggle} id="commerce" title="E-commerce & marketplace">
          <Multi title="Commerce" defs={COMMERCE} value={d.commerce ?? []} onChange={(v) => set('commerce', v)} />
          <Field label="Number of products" className="mt-3 max-w-xs"><Input type="number" min="0" value={d.product_count ?? ''} onChange={(e) => set('product_count', e.target.value === '' ? null : Number(e.target.value))} /></Field>
          <p className="mt-2 text-xs text-zinc-500">A third-party store integration (e.g. buy buttons) is not the same as a custom store with cart/checkout/inventory, and a listing site is not a production marketplace.</p>
        </Section>
      )}

      <Section open={section} toggle={toggle} id="optimization" title="Search & digital optimization">
        <Multi title="Optimization" defs={OPTIMIZATION} value={d.optimization ?? []} onChange={(v) => set('optimization', v)} />
      </Section>

      <Section open={section} toggle={toggle} id="additional" title="Scope, effort & costs">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Field label="Website content provided by"><Select value={d.content_by ?? 'unknown'} onChange={(e) => set('content_by', e.target.value as any)}><option value="unknown">Unknown</option><option value="client">Customer</option><option value="me">Me</option><option value="shared">Shared</option></Select></Field>
          <Field label="Images & branding provided by"><Select value={d.images_by ?? 'unknown'} onChange={(e) => set('images_by', e.target.value as any)}><option value="unknown">Unknown</option><option value="client">Customer</option><option value="me">Me</option><option value="stock">Stock images</option></Select></Field>
          <Field label="Expected revisions"><Select value={d.revisions ?? 'unknown'} onChange={(e) => set('revisions', e.target.value as any)}><option value="unknown">Unknown</option><option value="light">Light</option><option value="normal">Normal</option><option value="heavy">Heavy</option></Select></Field>
          <Field label="My estimated hours" hint="optional — overrides estimate"><Input type="number" min="0" step="0.5" value={d.estimated_hours ?? ''} onChange={(e) => set('estimated_hours', e.target.value === '' ? null : Number(e.target.value))} /></Field>
          <Field label="Direct project expenses"><MoneyInput value={d.direct_expenses_cents} onChange={(v) => set('direct_expenses_cents', v)} /></Field>
          <div />
          {txt('custom_functionality', 'Custom functionality', true)}{txt('third_party_subscriptions', 'Third-party subscriptions', true)}{txt('paid_integrations', 'Required paid integrations', true)}
          {txt('notes', 'Additional notes', true, 'md:col-span-3')}
        </div>
      </Section>

      <div className="flex flex-wrap items-center gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <span className="text-sm text-zinc-500">Selected: {[...(d.build_type ?? []), ...(d.features ?? []), ...(d.commerce ?? [])].map(labelOf).join(', ') || 'nothing yet'}</span>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" onClick={async () => { await save(); nav(`/ai?tab=readdy&consultation=${c.id}`) }}>Site-builder prompt</Button>
          {splitEntity(entity).client_id && <Button variant="outline" onClick={async () => { await save(); nav(`/clients?id=${splitEntity(entity).client_id}&tab=project&fromConsultation=${c.id}`) }}>Create website project</Button>}
        </div>
      </div>

      {/* live recommendation uses the current (possibly unsaved) form data */}
      <PricingPanel consultation={{ ...c, data: d, ...splitEntity(entity) }} />
    </div>
  )
}

// ---------------- Site-builder prompt ----------------
function ReaddyGenerator() {
  const [params] = useSearchParams()
  const { settings } = useSettings()
  const { rows: consultations } = useRows('consultations')
  const { rows: projects } = useRows('projects')
  const { lead: getLead, client: getClient } = useLookup()
  const m = useMut()
  const [entity, setEntity] = useState(params.get('lead') ? `lead:${params.get('lead')}` : params.get('client') ? `client:${params.get('client')}` : '')
  const [consId, setConsId] = useState(params.get('consultation') ?? '')
  const [projectId, setProjectId] = useState('')
  const [extra, setExtra] = useState('')
  const cons = consultations.find((c) => c.id === consId)
  useEffect(() => { if (cons && !entity) setEntity(joinEntity(cons.lead_id, cons.client_id)) }, [cons])
  const { lead_id, client_id } = splitEntity(entity)
  const project = projects.find((p) => p.id === projectId)
  const [purpose, setPurpose] = useState<'' | 'demo' | 'build'>('')
  const client = getClient(client_id ?? project?.client_id) ?? null
  const lead = getLead(lead_id) ?? getLead(client?.lead_id) ?? null // a client keeps its original lead's Google profile details
  const gen = useMemo(() => buildReaddyPromptWithinLimit({
    lead, client, consultation: cons?.data ?? null, purpose: purpose || undefined,
    notes: [project?.scope && `Agreed scope: ${project.scope}`, project?.requirements, extra].filter(Boolean).join('\n\n'),
  }, settings), [lead, client, cons, project, extra, settings, purpose])
  const effectivePurpose = purpose || readdyPurpose({ consultation: cons?.data ?? null })
  const [text, setText] = useState(gen.text)
  const [edited, setEdited] = useState(false)
  useEffect(() => { if (!edited) setText(gen.text) }, [gen.text])
  const len = text.length
  const ok = len < READDY_HARD_LIMIT
  const relCons = consultations.filter((c) => (!lead_id && !client_id) || c.lead_id === lead_id || c.client_id === client_id)
  const projectClient = client_id ?? lead?.client_id ?? null
  const relProjects = projects.filter((p) => !projectClient || p.client_id === projectClient)
  const { rows: demos } = useRows('demos')
  // Changing the source rebuilds the prompt; ask first if you've edited it by hand.
  const change = (fn: () => void) => { if (edited && !confirm('Replace your edited prompt with a new one for this selection?')) return; fn(); setEdited(false) }
  const saveToHistory = async () => {
    const savedClient = client?.id ?? null, savedLead = lead && !savedClient ? lead.id : (lead_id ?? null)
    const name = client?.business_name ?? lead?.business_name ?? cons?.data.business_name ?? 'untitled'
    await m.insert('generated_content', { kind: 'readdy_prompt', lead_id: savedLead, client_id: savedClient, title: `Site-builder prompt — ${name}`, content: text, meta: { length: len, consultation_id: consId || null, project_id: projectId || null, purpose: effectivePurpose } }, 'Prompt saved')
    // A free preview for a lead with no demo yet: start tracking it, so the demo follow-ups kick in.
    if (effectivePurpose === 'demo' && lead && !lead.client_id && !demos.some((x) => x.lead_id === lead.id && !['declined', 'expired', 'not_required'].includes(x.status))) {
      await m.insert('demos', { lead_id: lead.id, status: 'in_development', created_on: today(), consultation_id: consId || null }, 'Demo started — record the link on the lead when it is ready')
      const at = (x: string) => settings.stages.indexOf(x)
      if (at('Demo In Development') > at(lead.stage)) { await m.update('leads', lead.id, { stage: 'Demo In Development' }); await m.logActivity({ kind: 'stage_change', lead_id: lead.id, subject: `${lead.stage} → Demo In Development` }) }
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <Card title="Source">
        <div className="space-y-3">
          <Field label="Lead or client"><EntityPicker value={entity} onChange={(v) => change(() => { setEntity(v); setProjectId('') })} /></Field>
          <Field label="Consultation"><Select value={consId} onChange={(e) => { const v = e.target.value; change(() => setConsId(v)) }}><option value="">— none —</option>{relCons.map((c) => <option key={c.id} value={c.id}>{c.data.business_name || 'Consultation'} — {fmtDay(c.created_at)}</option>)}</Select></Field>
          <Field label="Website project"><Select value={projectId} onChange={(e) => { const v = e.target.value; change(() => setProjectId(v)) }}><option value="">— none —</option>{relProjects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field>
          <Field label="Purpose"><Select value={effectivePurpose} onChange={(e) => { const v = e.target.value as 'demo' | 'build'; change(() => setPurpose(v)) }}><option value="demo">Free preview (demo for a lead)</option><option value="build">Final website (after the consultation)</option></Select></Field>
          <Field label="Extra instructions"><Textarea value={extra} placeholder="e.g. Use dark green and gold. Mention they're family-owned." onChange={(e) => { setExtra(e.target.value); setEdited(false) }} /></Field>
          <p className="text-[11px] text-zinc-500">{effectivePurpose === 'demo' ? 'Preview: a polished one-page site. Gaps are filled with general content typical for the industry; reviews, awards, prices and other specifics are never invented.' : 'Final website: anything not known becomes a clearly marked [PLACEHOLDER: …] so you can fill it in.'} Better lead details (Google profile, About the business) give a better site. Copy the prompt into Readdy.ai yourself.</p>
        </div>
      </Card>
      <Card title={<div className="flex items-center gap-2">Prompt <Badge color={ok ? (len <= READDY_TARGET ? 'green' : 'amber') : 'red'}>{len.toLocaleString()} / {READDY_HARD_LIMIT.toLocaleString()} characters</Badge>{gen.condensed > 0 && !edited && <Badge color="blue">auto-condensed (level {gen.condensed})</Badge>}{edited && <Badge>edited</Badge>}</div>}
        actions={<><Button size="sm" variant="ghost" onClick={() => { setText(gen.text); setEdited(false) }}>Regenerate</Button><CopyButton text={text} label="Copy prompt" variant="primary" /></>}>
        <Textarea className="min-h-[60vh] font-mono text-xs" value={text} onChange={(e) => { setText(e.target.value); setEdited(true) }} />
        {!ok && <p className="mt-2 text-sm text-red-600">Over the 20,000-character limit — shorten the text before using it.</p>}
        <div className="mt-2 flex justify-end"><Button size="sm" variant="outline" disabled={!ok} onClick={saveToHistory}>{effectivePurpose === 'demo' && lead && !lead.client_id ? 'Save & start demo' : 'Save to history'}</Button></div>
      </Card>
    </div>
  )
}

function History() {
  const { rows } = useRows('generated_content')
  const { nameOf } = useLookup()
  const m = useMut()
  const nav = useNavigate()
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const s = q.trim().toLowerCase()
  const list = rows.filter((r) => (!kind || r.kind === kind) && (!s || [r.title, r.content, nameOf(r.lead_id, r.client_id)].some((v) => v?.toLowerCase().includes(s)))).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2"><Input className="w-64" placeholder="Search title, text, business…" value={q} onChange={(e) => setQ(e.target.value)} /><Select className="w-48" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All</option><option value="readdy_prompt">Readdy prompts</option><option value="email">Email drafts</option></Select></div>
      {list.length === 0 ? <Empty title="Nothing saved yet" /> : list.map((r) => (
        <Card key={r.id} title={<button onClick={() => setOpen(open === r.id ? null : r.id)} className="text-left">{r.title ?? r.kind} <span className="font-normal text-zinc-500">· {nameOf(r.lead_id, r.client_id)} · {fmtDay(r.created_at)} · {r.content.length.toLocaleString()} chars</span></button>}
          actions={<>{(r.client_id || r.lead_id) && <Button size="sm" variant="ghost" onClick={() => nav(r.client_id ? `/clients?id=${r.client_id}` : `/leads?id=${r.lead_id}`)}>Open {r.client_id ? 'client' : 'lead'}</Button>}<CopyButton text={r.content} /><Button size="sm" variant="ghost" onClick={() => confirm('Delete?') && m.remove('generated_content', r.id)}>Delete</Button></>}>
          {open === r.id ? <pre className="max-h-96 overflow-auto whitespace-pre-wrap text-xs">{r.content}</pre> : <p className="line-clamp-2 text-xs text-zinc-500">{r.content.slice(0, 300)}</p>}
        </Card>
      ))}
    </div>
  )
}
