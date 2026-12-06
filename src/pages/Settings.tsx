import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Card, Checkbox, Field, Input, MoneyInput, PageHeader, Select, Spinner, Tabs, Textarea } from '@/components/ui'
import { useSettings, useMut, useRows } from '@/lib/hooks'
import { DEFAULT_SETTINGS, DEFAULT_EMAIL_TEMPLATES, THEME_EVENT, WON_STAGE, LOST_STAGE, type AppSettings } from '@/lib/settings'
import { emailVars } from '@/lib/generators'
import { useLeaveGuard } from '@/lib/leave'
import { useMfaOn, setupItems } from '@/lib/setup'
import { ALL_TABLES, db, MODE, supabase } from '@/lib/db'
import { download, exportWorkbook } from '@/lib/spreadsheet'
import { RestoreBackup } from '@/components/RestoreBackup'
import { today, fmtDateTime } from '@/lib/dates'
import { useAuth, RECOVERY_FLAG } from '@/lib/auth'
import { resetDemoData } from '@/lib/demo'

export default function Settings() {
  const { settings, loading, save } = useSettings()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? (sessionStorage.getItem(RECOVERY_FLAG) ? 'security' : 'business')
  const { rows: leads } = useRows('leads')
  const { rows: services } = useRows('client_services')
  const mfaOn = useMfaOn()
  const [s, setS] = useState<AppSettings>(settings)
  useEffect(() => { setS(settings) }, [settings])
  const dirty = JSON.stringify(s) !== JSON.stringify(settings)
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setS((x) => ({ ...x, [k]: v }))
  useLeaveGuard(dirty)
  const knownVars = useMemo(() => new Set(Object.keys(emailVars(DEFAULT_SETTINGS, {}))), [])
  if (loading) return <Spinner />
  const stagesOk = s.stages.includes(WON_STAGE) && s.stages.includes(LOST_STAGE)
  const saveAll = async () => {
    if (!stagesOk) return alert(`Pipeline stages must include "${WON_STAGE}" and "${LOST_STAGE}".`)
    // Leads sitting on a stage that is being removed or renamed would drop out of the pipeline.
    const gone = settings.stages.filter((x) => !s.stages.includes(x)).map((x) => [x, leads.filter((l) => l.stage === x).length] as const).filter(([, n]) => n)
    if (gone.length && !confirm(`These stages still have leads on them:\n${gone.map(([x, n]) => `• ${x} (${n} lead${n === 1 ? '' : 's'})`).join('\n')}\n\nThose leads will keep the old stage name until you move them. Save anyway?`)) return
    await save(s)
  }
  const setup = setupItems(s, mfaOn)
  const todo = setup.filter((x) => !x.ok)
  const txt = (k: keyof AppSettings, label: string, cls = '') => <Field label={label} className={cls}><Input value={(s[k] as string) ?? ''} onChange={(e) => set(k, e.target.value as any)} /></Field>

  return (
    <div>
      <PageHeader title="Settings" sub="Changes apply going forward. Existing quotes, invoices and client services keep their agreed terms.">
        {dirty && <Badge color="amber">Unsaved changes</Badge>}
        <Button variant="ghost" disabled={!dirty} onClick={() => setS(settings)}>Discard</Button>
        <Button disabled={!dirty || !stagesOk} onClick={saveAll}>Save settings</Button>
      </PageHeader>
      {todo.length > 0 && (
        <Card className="mb-4 border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/30" title={`Finish setup (${setup.length - todo.length} of ${setup.length} done)`}>
          <ul className="space-y-1 text-sm">{todo.map((x) => <li key={x.label}><button className="text-left hover:underline" onClick={() => setParams({ tab: x.tab })}>○ {x.label} →</button></li>)}</ul>
        </Card>
      )}
      <Tabs className="mb-4" value={tab} onChange={(t) => setParams({ tab: t })} tabs={[
        { key: 'business', label: 'Business' }, { key: 'billing', label: 'Payments & tax' }, { key: 'packages', label: 'Service packages' }, { key: 'pricing', label: 'Pricing' },
        { key: 'sales', label: 'Sales & scoring' }, { key: 'templates', label: 'Templates' }, { key: 'automation', label: 'Automation' }, { key: 'integrations', label: 'Integrations' }, { key: 'data', label: 'Data & backup' }, { key: 'security', label: 'Security' },
      ]} />

      {tab === 'business' && (
        <Card><div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {txt('owner_name', 'My name')}{txt('business_name', 'Business name')}{txt('business_email', 'Business email')}{txt('business_phone', 'Business phone')}
          {txt('business_address', 'Business address (used in email footers — anti-spam laws such as CASL and CAN-SPAM require one)', 'md:col-span-2')}{txt('business_website', 'Business website')}{txt('business_location', 'City / region (used in prompts)')}
          <Field label="Time zone" hint={validZone(s.timezone) ? 'IANA name, e.g. Europe/London' : 'Unknown time zone — UTC is used'}><Input list="tz-list" value={s.timezone} onChange={(e) => set('timezone', e.target.value)} /><datalist id="tz-list">{TIME_ZONES.map((z) => <option key={z} value={z} />)}</datalist></Field>
          <Field label="About me (used in emails and scripts)" className="md:col-span-2"><Input value={s.about_me} onChange={(e) => set('about_me', e.target.value)} /></Field>
          <Field label="Email signature" className="md:col-span-2"><Textarea value={s.email_signature} onChange={(e) => set('email_signature', e.target.value)} /></Field>
          <Field label="Logo (PNG/JPG, shown on quotes and invoices)"><Input type="file" accept="image/png,image/jpeg" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 300_000) return alert('Please use a logo under 300 KB.'); const r = new FileReader(); r.onload = () => set('logo_data_url', String(r.result)); r.readAsDataURL(f) }} /></Field>
          <div className="flex items-end gap-2">{s.logo_data_url && <><img src={s.logo_data_url} alt="Logo" className="h-12 w-12 rounded object-contain ring-1 ring-zinc-200" /><Button size="sm" variant="ghost" onClick={() => set('logo_data_url', '')}>Remove</Button></>}</div>
          <Field label="Theme" hint="Applies when you save"><Select value={s.theme} onChange={(e) => { set('theme', e.target.value as AppSettings['theme']); localStorage.removeItem('wcrm:theme'); dispatchEvent(new Event(THEME_EVENT)) }}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></Select></Field>
          <Field label="Date format"><Select value={s.date_format} onChange={(e) => set('date_format', e.target.value)}><option value="MMM d, yyyy">Dec 5, 2026</option><option value="yyyy-MM-dd">2026-12-05</option><option value="dd/MM/yyyy">05/12/2026</option></Select></Field>
        </div></Card>
      )}

      {tab === 'billing' && (
        <div className="space-y-4">
          <Card title="Payment details (printed on invoices)">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Payment email"><Input type="email" value={s.payment_email} onChange={(e) => set('payment_email', e.target.value)} placeholder="Not set" /></Field>
              <Field label="Currency" hint={validCurrency(s.currency) ? 'ISO code, e.g. USD, EUR, GBP' : 'Unknown currency code'}><Input list="cur-list" value={s.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} /><datalist id="cur-list">{CURRENCIES.map((c) => <option key={c} value={c} />)}</datalist></Field>
              <Field label="Number format (locale)" hint={validLocale(s.locale) ? `Preview: ${previewMoney(s.currency, s.locale)}` : 'Unknown locale'}><Input value={s.locale} onChange={(e) => set('locale', e.target.value)} placeholder="en-US" /></Field>
              <Field label="Payment instructions" hint="{{payment_email}} is replaced" className="md:col-span-2"><Textarea value={s.payment_instructions} onChange={(e) => set('payment_instructions', e.target.value)} /></Field>
              <p className="text-xs text-zinc-500 md:col-span-2">The CRM never connects to your bank and never marks invoices paid without a payment you record.</p>
            </div>
          </Card>
          <Card title="Sales tax">
            <div className="space-y-3">
              {!s.tax.confirmed && <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">Tax collection is off. Confirm your sales-tax registration status with your tax authority or an accountant before enabling it.</p>}
              <Checkbox checked={s.tax.confirmed} onChange={(v) => set('tax', { ...s.tax, confirmed: v, enabled: v ? s.tax.enabled : false })} label="I have confirmed my registration status and tax obligations" />
              <Checkbox checked={s.tax.enabled} onChange={(v) => set('tax', { ...s.tax, enabled: v && s.tax.confirmed })} label="Charge tax on new quotes and invoices by default" />
              <div className="grid grid-cols-3 gap-3">
                <Field label="Label"><Input value={s.tax.label} onChange={(e) => set('tax', { ...s.tax, label: e.target.value })} /></Field>
                <Field label="Rate %"><PercentInput bp={s.tax.rate_bp} onChange={(rate_bp) => set('tax', { ...s.tax, rate_bp })} /></Field>
                <Field label="Registration number"><Input value={s.tax.registration_number} onChange={(e) => set('tax', { ...s.tax, registration_number: e.target.value })} /></Field>
              </div>
              <Field label="Registration threshold to watch (optional)" hint="Shows a tracker on Finances. Leave blank to hide it." className="max-w-xs"><MoneyInput value={s.tax.registration_threshold_cents || null} onChange={(v) => set('tax', { ...s.tax, registration_threshold_cents: v ?? 0 })} /></Field>
            </div>
          </Card>
          <Card title="Numbering & defaults">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Field label="Quote prefix"><Input value={s.numbering.quote_prefix} onChange={(e) => set('numbering', { ...s.numbering, quote_prefix: e.target.value })} /></Field>
              <Field label="Invoice prefix"><Input value={s.numbering.invoice_prefix} onChange={(e) => set('numbering', { ...s.numbering, invoice_prefix: e.target.value })} /></Field>
              <Field label="Quote validity (days)"><Input type="number" min="1" value={s.quote_defaults.validity_days} onChange={(e) => set('quote_defaults', { ...s.quote_defaults, validity_days: Number(e.target.value) })} /></Field>
              <Field label="Invoice due (days)"><Input type="number" min="0" value={s.invoice_defaults.due_days} onChange={(e) => set('invoice_defaults', { ...s.invoice_defaults, due_days: Number(e.target.value) })} /></Field>
              <Field label="Default payment terms" className="col-span-2"><Input value={s.quote_defaults.payment_terms} onChange={(e) => set('quote_defaults', { ...s.quote_defaults, payment_terms: e.target.value })} /></Field>
              <Field label="Default revision terms" className="col-span-2"><Input value={s.quote_defaults.revision_terms} onChange={(e) => set('quote_defaults', { ...s.quote_defaults, revision_terms: e.target.value })} /></Field>
              <Field label="Quote terms & conditions" className="col-span-2 md:col-span-4"><Textarea value={s.quote_defaults.terms} onChange={(e) => set('quote_defaults', { ...s.quote_defaults, terms: e.target.value })} /></Field>
              <Field label="Invoice notes" className="col-span-2 md:col-span-4"><Input value={s.invoice_defaults.notes} onChange={(e) => set('invoice_defaults', { ...s.invoice_defaults, notes: e.target.value })} /></Field>
            </div>
          </Card>
        </div>
      )}

      {tab === 'packages' && (
        <div className="space-y-3">
          <p className="text-sm text-zinc-500">Recurring packages are separate from development pricing. Editing here never changes existing client services (they keep their agreed price and inclusions). Domain charges are never bundled.</p>
          {s.packages.map((p, i) => (
            <Card key={p.key} title={<div className="flex items-center gap-2"><Input className="h-8 w-48" value={p.name} onChange={(e) => set('packages', s.packages.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /><Badge>{p.key}</Badge></div>}
              actions={<>
                <Checkbox checked={p.active} onChange={(v) => set('packages', s.packages.map((x, j) => (j === i ? { ...x, active: v } : x)))} label="Active" />
                {!DEFAULT_SETTINGS.packages.some((d) => d.key === p.key) && (services.some((x) => x.package_key === p.key)
                  ? <span className="ml-2 text-xs text-zinc-500">in use by clients</span>
                  : <Button size="sm" variant="ghost" className="ml-1 text-red-600" onClick={() => { if (confirm(`Delete the "${p.name}" package?`)) set('packages', s.packages.filter((_, j) => j !== i)) }}>Delete</Button>)}
              </>}>
              <div className="grid gap-3 md:grid-cols-[200px_1fr]">
                <Field label={p.monthly_cents == null ? 'Monthly price (blank = negotiated)' : 'Monthly price'}><MoneyInput value={p.monthly_cents} onChange={(v) => set('packages', s.packages.map((x, j) => (j === i ? { ...x, monthly_cents: v } : x)))} /></Field>
                <Field label="Inclusions (one per line)"><LinesInput value={p.inclusions} onChange={(v) => set('packages', s.packages.map((x, j) => (j === i ? { ...x, inclusions: v } : x)))} /></Field>
              </div>
            </Card>
          ))}
          <Button variant="outline" onClick={() => { const name = prompt('Package name'); if (name) set('packages', [...s.packages, { key: name.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + Date.now().toString(36), name, monthly_cents: null, inclusions: [], active: true }]) }}>+ Add package</Button>
          <p className="text-xs text-zinc-500">No guaranteed rankings, traffic or AI-search visibility should be promised for any package.</p>
        </div>
      )}

      {tab === 'pricing' && (
        <div className="space-y-4">
          <Card title="Private estimation inputs">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              <Field label="Internal hourly rate (private)"><MoneyInput value={s.hourly_rate_cents} onChange={(v) => set('hourly_rate_cents', v ?? 0)} /></Field>
              <Field label="Default expected paid months"><Input type="number" min="0" max="120" value={s.expected_paid_months} onChange={(e) => set('expected_paid_months', Number(e.target.value))} /></Field>
            </div>
            <p className="mt-2 text-xs text-zinc-500">Never shown to customers. No minimum price, setup fee, margin or discount is applied automatically.</p>
          </Card>
          <Card title="Internal pricing benchmarks (reference points, not public prices)">
            <div className="space-y-2">
              {s.benchmarks.map((b, i) => (
                <div key={b.key} className="grid grid-cols-2 items-end gap-2 md:grid-cols-[1fr_120px_120px_90px_90px]">
                  <Field label={i === 0 ? 'Category' : ''}><Input value={b.label} onChange={(e) => set('benchmarks', s.benchmarks.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></Field>
                  <Field label={i === 0 ? 'Low' : ''}><MoneyInput value={b.low_cents} onChange={(v) => set('benchmarks', s.benchmarks.map((x, j) => (j === i ? { ...x, low_cents: v } : x)))} placeholder="flexible" /></Field>
                  <Field label={i === 0 ? 'High' : ''}><MoneyInput value={b.high_cents} onChange={(v) => set('benchmarks', s.benchmarks.map((x, j) => (j === i ? { ...x, high_cents: v } : x)))} placeholder="flexible" /></Field>
                  <Field label={i === 0 ? 'Base hrs min' : ''}><Input type="number" min="0" value={b.base_hours[0]} onChange={(e) => set('benchmarks', s.benchmarks.map((x, j) => (j === i ? { ...x, base_hours: [Number(e.target.value), x.base_hours[1]] } : x)))} /></Field>
                  <Field label={i === 0 ? 'Base hrs max' : ''}><Input type="number" min="0" value={b.base_hours[1]} onChange={(e) => set('benchmarks', s.benchmarks.map((x, j) => (j === i ? { ...x, base_hours: [x.base_hours[0], Number(e.target.value)] } : x)))} /></Field>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-zinc-500">Leave low/high blank for “flexible” categories (priced from estimated hours). Base hours are internal assumptions used for estimates — adjust them as you record actual hours.</p>
          </Card>
        </div>
      )}

      {tab === 'sales' && (
        <div className="space-y-4">
          <Card title="Lead scoring weights (default total 100)">
            <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
              {(['website', 'industry', 'reputation', 'contactability', 'value', 'engagement'] as const).map((k) => <Field key={k} label={k}><Input type="number" min="0" max="100" value={s.scoring[k]} onChange={(e) => set('scoring', { ...s.scoring, [k]: Number(e.target.value) })} /></Field>)}
            </div>
            <p className="mt-1 text-xs text-zinc-500">Total: {(['website', 'industry', 'reputation', 'contactability', 'value', 'engagement'] as const).reduce((a, k) => a + s.scoring[k], 0)}</p>
            <Field label="Target industries (one per line)" className="mt-3"><LinesInput value={s.scoring.target_industries} onChange={(v) => set('scoring', { ...s.scoring, target_industries: v })} /></Field>
          </Card>
          <Card title="Pipeline stages (one per line; keep “Closed Won” and “Closed Lost”)">
            <LinesInput className="min-h-56" value={s.stages} onChange={(v) => set('stages', v)} />
            {!stagesOk && <p className="mt-1 text-sm text-red-600">“Closed Won” and “Closed Lost” are required for the conversion workflows — you can't save without them.</p>}
            {stagesOk && ['New Lead', 'Demo Sent', 'Quote Sent'].some((x) => !s.stages.includes(x)) && <p className="mt-1 text-xs text-amber-700">“New Lead”, “Demo Sent” and “Quote Sent” are used for automatic stage moves; without them those moves are skipped.</p>}
          </Card>
          <Card title="Daily and weekly targets (shown on the dashboard)">
            <div className="grid grid-cols-3 gap-3">
              <Field label="Calls per day"><Input type="number" min="0" value={s.targets.daily_calls} onChange={(e) => set('targets', { ...s.targets, daily_calls: Number(e.target.value) })} /></Field>
              <Field label="Emails per day"><Input type="number" min="0" value={s.targets.daily_emails} onChange={(e) => set('targets', { ...s.targets, daily_emails: Number(e.target.value) })} /></Field>
              <Field label="Consultations per week"><Input type="number" min="0" value={s.targets.weekly_consultations} onChange={(e) => set('targets', { ...s.targets, weekly_consultations: Number(e.target.value) })} /></Field>
            </div>
          </Card>
        </div>
      )}

      {tab === 'templates' && (
        <div className="space-y-3">
          <div className="text-sm text-zinc-500">Variables you can use (blank when they don't apply, e.g. no demo yet):
            <div className="mt-1 flex flex-wrap gap-1">{[...knownVars].sort().map((v) => <code key={v} className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">{`{{${v}}}`}</code>)}</div>
          </div>
          {s.email_templates.map((t, i) => (
            <Card key={t.key} title={t.name} actions={<Button size="sm" variant="ghost" onClick={() => { const d = DEFAULT_EMAIL_TEMPLATES.find((x) => x.key === t.key); if (d && confirm('Reset this template to default?')) set('email_templates', s.email_templates.map((x, j) => (j === i ? d : x))) }}>Reset</Button>}>
              <Field label="Subject"><Input value={t.subject} onChange={(e) => set('email_templates', s.email_templates.map((x, j) => (j === i ? { ...x, subject: e.target.value } : x)))} /></Field>
              <Field label="Body" className="mt-2"><Textarea className="min-h-40" value={t.body} onChange={(e) => set('email_templates', s.email_templates.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} /></Field>
              {(() => { const bad = [...new Set([...(t.subject + t.body).matchAll(/\{\{(\w+)\}\}/g)].map((x) => x[1]).filter((v) => !knownVars.has(v)))]; return bad.length > 0 && <p className="mt-2 text-xs text-red-600">Unknown variable{bad.length > 1 ? 's' : ''} {bad.map((v) => `{{${v}}}`).join(', ')} — {bad.length > 1 ? 'these' : 'this'} would come out blank. Check the spelling against the list above.</p> })()}
            </Card>
          ))}
          <Card title="Site-builder prompt"><div className="grid gap-3"><Field label="AI website builder you paste prompts into" hint="No API connection — prompts are copied by hand"><Input value={s.site_builder_name} onChange={(e) => set('site_builder_name', e.target.value)} /></Field><Field label="Default design direction"><Textarea value={s.readdy_template_notes} onChange={(e) => set('readdy_template_notes', e.target.value)} /></Field></div></Card>
          <p className="text-xs text-zinc-500">Cold call scripts are edited from Outreach → Scripts.</p>
        </div>
      )}

      {tab === 'automation' && (<div className="space-y-4">
        <Card title="Reminder rules">
          <div className="space-y-3">
            <Checkbox checked={s.automation.initial_outreach_task} onChange={(v) => set('automation', { ...s.automation, initial_outreach_task: v })} label="Create a first-contact task when a lead is added manually" />
            <Checkbox checked={s.automation.overdue_invoice_tasks} onChange={(v) => set('automation', { ...s.automation, overdue_invoice_tasks: v })} label="Chase unpaid invoices: tasks on the due date, then 3, 10 and 30 days late" />
            <Checkbox checked={s.automation.auto_recurring_drafts} onChange={(v) => set('automation', { ...s.automation, auto_recurring_drafts: v })} label="Prepare monthly-plan invoices automatically as drafts (you review and send them; nothing is emailed)" />
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {([['no_answer_retry_business_days', 'Retry after no answer (business days)'], ['max_call_attempts', 'Unanswered calls before switching to email'], ['demo_expiry_days', 'Demo availability (days)'], ['demo_followup_days', 'Demo follow-up after (days)'], ['quote_followup_days', 'Quote follow-up after (days)'], ['domain_renewal_notice_days', 'Domain renewal notice (days before)'], ['service_task_days_before', 'Monthly service tasks (days before billing)']] as const).map(([k, l]) => (
                <Field key={k} label={l}><Input type="number" min="0" max="365" value={s.automation[k]} onChange={(e) => set('automation', { ...s.automation, [k]: Number(e.target.value) })} /></Field>
              ))}
            </div>
            <p className="text-xs text-zinc-500">Tasks are de-duplicated with unique keys. Obsolete prospecting tasks are cancelled when a lead is closed, archived or marked do-not-contact. Reminders are worked out whenever the app is open. Nothing is ever sent to customers automatically.</p>
          </div>
        </Card>
      </div>)}

      {tab === 'integrations' && <Integrations />}
      {tab === 'data' && <DataBackup />}
      {tab === 'security' && <Security />}
    </div>
  )
}

function Integrations() {
  const rows: [string, string, string][] = [
    ['Supabase (database & auth)', MODE === 'supabase' ? 'Connected' : 'Not configured — Demo Mode', MODE === 'supabase' ? 'Owner-only access enforced by Row Level Security.' : 'Data stays in this browser. To use your own Supabase project, see docs/INSTALLATION.md.'],
    ['Email', 'Manual', 'Emails are drafted here, then copied or opened in your mail app. Nothing is ever sent automatically.'],
    ['Calendar', 'Export', 'Use Calendar → Export .ics to add events to any calendar app.'],
    ['AI providers', 'Off', 'No AI API is called. Pricing is rule-based; for a second opinion, copy the generated prompt into an AI assistant of your choice.'],
    ['AI website builder', 'Manual', 'Copy the generated site-builder prompt into your builder. No API integration.'],
  ]
  return <Card title="Integrations"><ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{rows.map(([n, st, d]) => <li key={n} className="py-2.5"><div className="flex items-center gap-2 text-sm font-medium">{n}<Badge color={st === 'Connected' ? 'green' : st.startsWith('Not configured') ? 'amber' : 'gray'}>{st}</Badge></div><p className="text-xs text-zinc-500">{d}</p></li>)}</ul></Card>
}

function DataBackup() {
  const m = useMut()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const all = async () => Object.fromEntries(await Promise.all(ALL_TABLES.map(async (t) => [t, await db.list(t)] as const)))
  return (
    <div className="space-y-4">
      <Card title="Export">
        <div className="flex flex-wrap gap-2">
          <Button loading={busy} onClick={async () => { setBusy(true); try { const d = await all(); download(new Blob([JSON.stringify({ format: 'website-crm-backup', version: 1, exported_at: new Date().toISOString(), tables: d }, null, 2)], { type: 'application/json' }), `website-crm-backup-${today()}.json`) } finally { setBusy(false) } }}>Full JSON export (all tables)</Button>
          <Button variant="outline" loading={busy} onClick={async () => { setBusy(true); try { const d = await all(); exportWorkbook(Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'settings').map(([k, rows]) => [k, (rows as any[]).map((r) => Object.fromEntries(Object.entries(r).map(([a, b]) => [a, typeof b === 'object' && b !== null ? JSON.stringify(b) : b])))])), `website-crm-all-${today()}`) } finally { setBusy(false) } }}>Excel workbook (all tables)</Button>
        </div>
        <p className="mt-2 text-xs text-zinc-500">The JSON export contains every record and can be restored below (into local mode, or into an empty cloud database). CSV/Excel exports are for reading and analysis — they are not a complete restorable backup. Receipt files in storage are not included; download them separately. For full database backups use <code>supabase db dump</code> (see docs/DEPLOYMENT.md).</p>
      </Card>
      <RestoreBackup />
      {MODE === 'local' && (
        <Card title="Demo data">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={async () => { if (confirm('Replace everything in this browser with fresh demo data?')) { resetDemoData(); await qc.invalidateQueries(); m.toast('Demo data reset') } }}>Reset demo data</Button>
            <Button variant="danger" onClick={async () => { if (confirm('Delete ALL data in this browser, including the demo data? This cannot be undone. Export a backup first.')) { for (const t of ALL_TABLES) localStorage.removeItem(`wcrm:${t}`); await qc.invalidateQueries(); m.toast('Browser data cleared') } }}>Start empty</Button>
          </div>
          <p className="mt-2 text-xs text-zinc-500">Demo Mode keeps everything in this browser's local storage. Nothing is sent to a server.</p>
        </Card>
      )}
    </div>
  )
}

/** One item per line. Keeps what you type (blank lines, trailing spaces) while editing; saves the trimmed list. */
function LinesInput({ value, onChange, className }: { value: string[]; onChange: (v: string[]) => void; className?: string }) {
  const parse = (t: string) => t.split('\n').map((x) => x.trim()).filter(Boolean)
  const [text, setText] = useState(value.join('\n'))
  useEffect(() => { if (JSON.stringify(parse(text)) !== JSON.stringify(value)) setText(value.join('\n')) }, [value])
  return <Textarea className={className} value={text} onChange={(e) => { setText(e.target.value); onChange(parse(e.target.value)) }} />
}

/** A percentage typed freely (e.g. 14.975), stored as basis points. */
function PercentInput({ bp, onChange }: { bp: number; onChange: (bp: number) => void }) {
  const [text, setText] = useState(String(bp / 100))
  useEffect(() => { if (Math.round(Number(text) * 100) !== bp) setText(String(bp / 100)) }, [bp])
  const n = Number(text)
  const bad = text.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100
  return <Input inputMode="decimal" value={text} className={bad ? 'border-red-400' : ''} onChange={(e) => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= 0 && v <= 100) onChange(Math.round(v * 100)) }} />
}

function Security() {
  const { session, signOut } = useAuth()
  const m = useMut()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [qr, setQr] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [factors, setFactors] = useState<{ id: string; created_at: string }[] | null>(null)
  const [recovery, setRecovery] = useState(() => !!sessionStorage.getItem(RECOVERY_FLAG))
  const load = async () => { const { data } = await supabase!.auth.mfa.listFactors(); setFactors((data?.totp ?? []).map((f) => ({ id: f.id, created_at: f.created_at }))) }
  useEffect(() => { if (MODE === 'supabase') load() }, [])
  if (MODE === 'local') return <Card title="Security"><p className="text-sm">Demo Mode has no login and stores data only in this browser. Connect your own Supabase project for owner-only sign-in with two-factor authentication (docs/INSTALLATION.md).</p></Card>
  const startSetup = async () => {
    // Clear any half-finished setup first, so repeated clicks don't pile up unverified authenticators.
    const { data } = await supabase!.auth.mfa.listFactors()
    for (const f of data?.all ?? []) if (f.status === 'unverified') await supabase!.auth.mfa.unenroll({ factorId: f.id })
    const { data: d, error } = await supabase!.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Authenticator ${today()}` })
    if (error) return m.toast(error.message, 'err')
    setQr({ id: d.id, qr: d.totp.qr_code, secret: d.totp.secret })
  }
  const changePw = async () => {
    const { error } = await supabase!.auth.updateUser({ password: pw })
    if (error) return m.toast(error.message, 'err')
    m.toast('Password changed'); setPw(''); setPw2(''); sessionStorage.removeItem(RECOVERY_FLAG); setRecovery(false)
  }
  return (
    <div className="space-y-4">
      <Card title="Account"><p className="text-sm">Signed in as <b>{session?.user.email}</b>. Access is restricted to the single owner user registered in the database.</p><Button className="mt-2" variant="outline" onClick={signOut}>Sign out</Button></Card>
      <Card title="Change password" className={recovery ? 'ring-2 ring-amber-400' : ''}>
        {recovery && <p className="mb-2 rounded-md bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">You opened a password-reset link. Choose your new password now.</p>}
        <div className="flex flex-wrap gap-2">
          <Input className="w-64" type="password" autoComplete="new-password" placeholder="New password (12+ characters)" value={pw} onChange={(e) => setPw(e.target.value)} />
          <Input className="w-64" type="password" autoComplete="new-password" placeholder="Type it again" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          <Button disabled={pw.length < 12 || pw !== pw2} onClick={changePw}>Update</Button>
        </div>
        {pw2 && pw !== pw2 && <p className="mt-1 text-xs text-red-600">The two passwords don't match.</p>}
      </Card>
      <Card title="Two-factor sign-in (authenticator app)" actions={factors && (factors.length ? <Badge color="green">On</Badge> : <Badge color="amber">Off</Badge>)}>
        {factors && factors.length > 0 && !qr && (
          <div className="space-y-2 text-sm">
            <p>Two-factor is on: signing in needs your password and a 6-digit code from your authenticator app.</p>
            {factors.map((f) => (
              <div key={f.id} className="flex items-center gap-2 text-xs text-zinc-500">Authenticator added {fmtDateTime(f.created_at)}
                <Button size="sm" variant="ghost" className="text-red-600" onClick={async () => {
                  if (!confirm('Turn off two-factor sign-in? Anyone with your password could then open the CRM.')) return
                  const { error } = await supabase!.auth.mfa.unenroll({ factorId: f.id }); if (error) return m.toast(error.message, 'err')
                  await supabase!.auth.refreshSession(); m.toast('Two-factor turned off'); load()
                }}>Remove</Button>
              </div>
            ))}
          </div>
        )}
        {factors && factors.length === 0 && !qr && (
          <div className="space-y-2 text-sm">
            <p>Add a second step to signing in: a 6-digit code from an app on your phone (Google Authenticator, Microsoft Authenticator, 1Password…).</p>
            <Button variant="outline" onClick={startSetup}>Set up authenticator app</Button>
          </div>
        )}
        {qr && (
          <div className="space-y-2 text-sm">
            <p>1. Scan this with your authenticator app (or type the key). 2. Enter the 6-digit code it shows.</p>
            <img src={qr.qr} alt="Scan with your authenticator app" className="h-44 w-44 bg-white p-2" />
            <p className="text-xs text-zinc-500">Key: <code className="select-all">{qr.secret}</code></p>
            <div className="flex gap-2">
              <Input className="w-40" inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value)} />
              <Button onClick={async () => { const { error } = await supabase!.auth.mfa.challengeAndVerify({ factorId: qr.id, code: code.replace(/\s/g, '') }); if (error) return m.toast('That code did not work — try the newest one', 'err'); m.toast('Two-factor turned on'); setQr(null); setCode(''); load() }}>Verify</Button>
              <Button variant="ghost" onClick={async () => { await supabase!.auth.mfa.unenroll({ factorId: qr.id }); setQr(null); setCode('') }}>Cancel</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}

const TIME_ZONES = ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Toronto', 'America/Vancouver', 'America/Sao_Paulo', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland']
const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'INR', 'JPY', 'CHF', 'SEK', 'ZAR', 'BRL']
function validZone(z: string) { try { new Intl.DateTimeFormat('en', { timeZone: z }); return !!z } catch { return false } }
function validCurrency(c: string) { try { new Intl.NumberFormat('en', { style: 'currency', currency: c }); return /^[A-Z]{3}$/.test(c) } catch { return false } }
function validLocale(l: string) { try { return !!l && Intl.NumberFormat.supportedLocalesOf([l]).length > 0 } catch { return false } }
function previewMoney(c: string, l: string) { try { return new Intl.NumberFormat(l, { style: 'currency', currency: validCurrency(c) ? c : 'USD' }).format(1234.5) } catch { return '' } }

export { DEFAULT_SETTINGS }
