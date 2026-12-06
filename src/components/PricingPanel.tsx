import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, Field, MoneyInput, Select, Textarea, CopyButton, Input, Table, th, td } from './ui'
import { useMut, useRows, useSettings } from '@/lib/hooks'
import type { Consultation, PricingRecord } from '@/lib/types'
import { recommendPrice, firstYearRevenue, internalCost, selectedFeatures, type PricingResult } from '@/lib/pricing'
import { buildExternalPricingPrompt, parseExternalAI, type ExternalAI } from '@/lib/generators'
import { formatMoney } from '@/lib/money'
import { fmtDay } from '@/lib/dates'

const $ = (c: number | null | undefined) => formatMoney(c, undefined, { whole: true })

export function PricingPanel({ consultation }: { consultation: Consultation }) {
  const { settings } = useSettings()
  const { rows: history } = useRows('pricing_records')
  const m = useMut()
  const nav = useNavigate()
  const d = consultation.data
  const r: PricingResult = useMemo(() => recommendPrice(d, settings, history), [d, settings, history])
  const records = history.filter((h) => h.consultation_id === consultation.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  const current = records[0]
  const [price, setPrice] = useState<number | null>(current?.proposed_price_cents ?? r.recommended)
  const [pkg, setPkg] = useState<string>(current?.package_key ?? r.suggestedPackage?.key ?? '')
  const [monthly, setMonthly] = useState<number | null>(settings.packages.find((p) => p.key === (current?.package_key ?? r.suggestedPackage?.key))?.monthly_cents ?? null)
  const [months, setMonths] = useState(settings.expected_paid_months)
  const [ext, setExt] = useState('')
  const [extResult, setExtResult] = useState<ExternalAI | null>(null)
  const [extErr, setExtErr] = useState('')
  const [showPrompt, setShowPrompt] = useState(false)
  // Until you type your own price (or a saved decision exists), the decision fields follow the live recommendation.
  const [touched, setTouched] = useState(!!current)
  useEffect(() => {
    if (touched) return
    setPrice(r.recommended)
    setPkg(r.suggestedPackage?.key ?? '')
    setMonthly(r.suggestedPackage?.monthly_cents ?? null)
  }, [touched, r.recommended, r.suggestedPackage?.key])

  const hoursMid = (r.hours[0] + r.hours[1]) / 2
  const cost = internalCost(hoursMid, settings.hourly_rate_cents, r.directExpenses)
  const contribution = price != null ? price - cost : null
  const fy = firstYearRevenue(price ?? 0, monthly, months)

  const scenarios = useMemo(() => {
    const prices = Array.from(new Set([r.competitive, r.recommended, r.upper, price ?? r.recommended])).sort((a, b) => a - b)
    const pk = settings.packages.filter((p) => p.active && p.monthly_cents != null)
    return { prices, pk }
  }, [r, price, settings.packages])

  const saveRecord = async (patch: Partial<PricingRecord> = {}) => {
    const base = {
      consultation_id: consultation.id, lead_id: consultation.lead_id, client_id: consultation.client_id, source: extResult ? 'external_ai' as const : 'rules' as const,
      category: r.category, features: selectedFeatures(d), recommendation: { rules: r, external: extResult }, proposed_price_cents: price, package_key: pkg || null,
    }
    if (current && current.outcome === 'pending') return m.update('pricing_records', current.id, { ...base, ...patch }, 'Pricing record updated')
    return m.insert('pricing_records', { ...base, outcome: 'pending', ...patch }, 'Pricing record saved')
  }

  const importExt = () => {
    const p = parseExternalAI(ext)
    if (!p.ok) { setExtErr(p.error); setExtResult(null); return }
    setExtErr(''); setExtResult(p.data)
  }

  return (
    <div className="space-y-4">
      <Card title={<div className="flex items-center gap-2">Pricing recommendation <Badge color="violet">{r.engine}</Badge></div>}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div><div className="text-[11px] uppercase text-zinc-400">Category</div><div className="font-medium">{r.categoryLabel}</div></div>
          <div><div className="text-[11px] uppercase text-zinc-400">Complexity</div><div className="font-medium capitalize">{r.complexity}</div></div>
          <div><div className="text-[11px] uppercase text-zinc-400">Estimated hours</div><div className="font-medium">{r.hours[0] === r.hours[1] ? r.hours[0] : `${r.hours[0]}–${r.hours[1]}`} h <span className="text-xs text-zinc-500">({r.hoursSource})</span></div></div>
          <div><div className="text-[11px] uppercase text-zinc-400">Confidence</div><Badge color={r.confidence === 'high' ? 'green' : r.confidence === 'medium' ? 'amber' : 'red'}>{r.confidence}</Badge></div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3 rounded-lg bg-zinc-50 p-3 text-center dark:bg-zinc-800/50">
          <div><div className="text-xs text-zinc-500">Competitive</div><div className="text-lg font-semibold">{$(r.competitive)}</div></div>
          <div className="rounded-md bg-white py-1 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-700"><div className="text-xs text-zinc-500">Recommended</div><div className="text-2xl font-semibold">{$(r.recommended)}</div></div>
          <div><div className="text-xs text-zinc-500">Upper negotiation</div><div className="text-lg font-semibold">{$(r.upper)}</div></div>
        </div>
        <p className="mt-1 text-center text-[11px] text-zinc-500">Range {$(r.competitive)}–{$(r.upper)}. The competitive figure is a suggestion, not a minimum. You set the final price.</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <h4 className="mb-1 text-xs font-semibold uppercase text-zinc-500">Why</h4>
            <ul className="list-disc space-y-1 pl-4 text-sm">{[...r.explanation, ...r.complexityReasons].map((x, i) => <li key={i}>{x}</li>)}{r.historyNote && <li>{r.historyNote}</li>}</ul>
            {r.tradeoffs.length > 0 && <><h4 className="mb-1 mt-3 text-xs font-semibold uppercase text-amber-600">Trade-offs</h4><ul className="list-disc space-y-1 pl-4 text-sm">{r.tradeoffs.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
          </div>
          <div>
            <h4 className="mb-1 text-xs font-semibold uppercase text-zinc-500">Internal cost estimate (private)</h4>
            <div className="space-y-0.5 text-sm">
              <div className="flex justify-between"><span>Time cost ({settings.hourly_rate_cents / 100}/h × hours)</span><span>{$(r.timeCost[0])}–{$(r.timeCost[1])}</span></div>
              <div className="flex justify-between"><span>Direct cash expenses</span><span>{$(r.directExpenses)}</span></div>
              <div className="flex justify-between font-medium"><span>Estimated internal cost</span><span>{$(r.internalCost[0])}–{$(r.internalCost[1])}</span></div>
              <p className="text-[11px] text-zinc-500">Time cost is an estimate of your effort, not a cash expense.</p>
            </div>
            {r.risks.length > 0 && <><h4 className="mb-1 mt-3 text-xs font-semibold uppercase text-zinc-500">Risks</h4><ul className="list-disc space-y-1 pl-4 text-sm">{r.risks.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
            {r.thirdPartyCosts.length > 0 && <><h4 className="mb-1 mt-3 text-xs font-semibold uppercase text-zinc-500">Third-party costs</h4><ul className="list-disc space-y-1 pl-4 text-sm">{r.thirdPartyCosts.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
          </div>
        </div>
        {r.missing.length > 0 && (
          <div className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <b>Questions that would change the price:</b>
            <ul className="mt-1 list-disc pl-5">{r.missing.map((x) => <li key={x.field}>{x.question}</li>)}</ul>
            <p className="mt-1 text-xs">Answer these in the consultation form above, then the recommendation updates automatically.</p>
          </div>
        )}
        {r.suggestedPackage && <p className="mt-3 text-sm"><Badge color="green">Suggested package</Badge> <b>{r.suggestedPackage.name}</b>{r.suggestedPackage.monthly_cents != null && ` (${formatMoney(r.suggestedPackage.monthly_cents)}/mo)`} — {r.suggestedPackage.reason}</p>}
      </Card>

      <Card title="Your decision & revenue view">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Development price (you decide)"><MoneyInput value={price} onChange={(v) => { setTouched(true); setPrice(v) }} /></Field>
          <Field label="Monthly package"><Select value={pkg} onChange={(e) => { setTouched(true); setPkg(e.target.value); setMonthly(settings.packages.find((p) => p.key === e.target.value)?.monthly_cents ?? null) }}><option value="">None</option>{settings.packages.filter((p) => p.active).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</Select></Field>
          <Field label="Monthly fee"><MoneyInput value={monthly} onChange={(v) => { setTouched(true); setMonthly(v) }} disabled={!pkg} /></Field>
          <Field label="Expected paid months"><Input type="number" min="0" max="120" value={months} onChange={(e) => setMonths(Math.max(0, Number(e.target.value)))} /></Field>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <div><div className="text-xs text-zinc-500">Development revenue</div><div className="font-semibold">{$(price)}</div></div>
          <div><div className="text-xs text-zinc-500">Recurring ({months} mo)</div><div className="font-semibold">{$(fy.recurring)}</div></div>
          <div><div className="text-xs text-zinc-500">Potential first-year revenue</div><div className="font-semibold">{$(fy.total)}</div></div>
          <div><div className="text-xs text-zinc-500">Est. development contribution</div><div className={`font-semibold ${contribution != null && contribution < 0 ? 'text-red-600' : ''}`}>{$(contribution)}</div></div>
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">Potential first-year revenue assumes {months} successful monthly payments — not guaranteed revenue or profit. Contribution = price − (mid-estimate hours × internal rate + direct expenses); an economic estimate, not accounting profit.</p>
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium">Compare prices × packages</summary>
          <Table className="mt-2">
            <thead><tr><th className={th}>Development price</th>{scenarios.pk.map((p) => <th key={p.key} className={th}>{p.name} ({$(p.monthly_cents)}/mo)</th>)}<th className={th}>No package</th></tr></thead>
            <tbody>{scenarios.prices.map((pr) => <tr key={pr}><td className={td + ' font-medium'}>{$(pr)}</td>{scenarios.pk.map((p) => <td key={p.key} className={td}>{$(firstYearRevenue(pr, p.monthly_cents, months).total)}</td>)}<td className={td}>{$(pr)}</td></tr>)}</tbody>
          </Table>
          <p className="mt-1 text-[11px] text-zinc-500">Potential first-year revenue for each combination, assuming {months} paid months.</p>
        </details>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => saveRecord()}>Save pricing decision</Button>
          <Button variant="outline" onClick={async () => { const rec = await saveRecord(); nav(`/finances?tab=quotes&new=1&consultation=${consultation.id}&pricing=${rec.id}`) }}>Create quote</Button>
          <Button variant="outline" onClick={() => nav(`/ai?tab=readdy&consultation=${consultation.id}`)}>Site-builder prompt</Button>
        </div>
      </Card>

      <details className="rounded-lg border border-zinc-200 bg-white px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
        <summary className="cursor-pointer text-sm text-zinc-500">Advanced (optional): second opinion from Claude or ChatGPT</summary>
        <p className="my-2 text-sm text-zinc-600 dark:text-zinc-400">Not needed — the price above comes from your own rules. If you ever want one, copy this prompt into your own chat and paste the reply below. Nothing is sent automatically.</p>
        <div className="flex gap-2"><CopyButton text={buildExternalPricingPrompt(d, settings, r)} label="Copy prompt" /><Button size="sm" variant="ghost" onClick={() => setShowPrompt(!showPrompt)}>{showPrompt ? 'Hide' : 'Show'} prompt</Button></div>
        {showPrompt && <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-zinc-50 p-3 text-xs dark:bg-zinc-800">{buildExternalPricingPrompt(d, settings, r)}</pre>}
        <Field label="Paste the AI reply" className="mt-3"><Textarea value={ext} onChange={(e) => setExt(e.target.value)} placeholder='…{"category": "...", "recommended_price": 400, ...}' /></Field>
        <div className="mt-2 flex gap-2"><Button size="sm" variant="outline" disabled={!ext.trim()} onClick={importExt}>Validate & import</Button></div>
        {extErr && <p className="mt-2 text-sm text-red-600">Could not import: {extErr}</p>}
        {extResult && (
          <div className="mt-3 rounded-md border border-violet-200 p-3 text-sm dark:border-violet-900">
            <Badge color="violet">External AI (validated)</Badge>
            <p className="mt-2">{extResult.category} · {extResult.complexity} · {extResult.hours_low}–{extResult.hours_high} h · confidence {extResult.confidence}</p>
            <p className="font-medium">${extResult.competitive_price} / <b>${extResult.recommended_price}</b> / ${extResult.upper_price}{extResult.suggested_package && ` · ${extResult.suggested_package}`}</p>
            {extResult.explanation && <p className="mt-1 text-zinc-600 dark:text-zinc-400">{extResult.explanation}</p>}
            {extResult.risks.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{extResult.risks.map((x, i) => <li key={i}>{x}</li>)}</ul>}
            <Button size="sm" className="mt-2" onClick={() => { setTouched(true); setPrice(Math.round(extResult.recommended_price * 100)) }}>Use ${extResult.recommended_price} as my price</Button>
          </div>
        )}
      </details>

      <Card title="Negotiation history">
        {records.length === 0 ? <p className="text-sm text-zinc-500">No saved pricing decisions yet.</p> : records.map((rec) => <NegotiationRow key={rec.id} rec={rec} />)}
      </Card>

      <Card title="Comparable past projects used as references">
        {r.comparables.length === 0 ? <p className="text-sm text-zinc-500">No comparable records yet. As you record accepted and rejected quotes, they appear here (needs 3+ accepted to influence the price).</p> : (
          <Table><thead><tr>{['Category', 'Outcome', 'Proposed', 'Final', 'Package', 'Similarity', 'Note'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{r.comparables.map((c) => <tr key={c.id}><td className={td}>{c.category}</td><td className={td}><Badge color={c.outcome === 'accepted' ? 'green' : 'red'}>{c.outcome}</Badge></td><td className={td}>{$(c.proposed_price_cents)}</td><td className={td}>{$(c.final_price_cents)}</td><td className={td}>{c.package_key ?? '—'}</td><td className={td}>{Math.round(c.similarity * 100)}%</td><td className={td + ' text-xs'}>{c.notes}</td></tr>)}</tbody>
          </Table>
        )}
      </Card>
    </div>
  )
}

function NegotiationRow({ rec }: { rec: PricingRecord }) {
  const m = useMut()
  const [f, setF] = useState(rec)
  const set = (k: keyof PricingRecord, v: any) => setF({ ...f, [k]: v })
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 border-b border-zinc-100 pb-3 last:border-0 dark:border-zinc-800 md:grid-cols-6">
      <div className="col-span-2 text-xs text-zinc-500 md:col-span-6">{fmtDay(rec.created_at)} · {rec.source === 'external_ai' ? 'external AI' : 'rules'} · recommended {$(rec.recommendation?.rules?.recommended)}</div>
      <Field label="My proposed"><MoneyInput value={f.proposed_price_cents} onChange={(v) => set('proposed_price_cents', v)} /></Field>
      <Field label="Counteroffer"><MoneyInput value={f.counteroffer_cents} onChange={(v) => set('counteroffer_cents', v)} /></Field>
      <Field label="Final negotiated"><MoneyInput value={f.final_price_cents} onChange={(v) => set('final_price_cents', v)} /></Field>
      <Field label="Outcome"><Select value={f.outcome} onChange={(e) => set('outcome', e.target.value)}><option value="pending">Pending</option><option value="accepted">Accepted</option><option value="rejected">Rejected</option></Select></Field>
      <Field label="Actual hours"><Input type="number" min="0" step="0.25" value={f.actual_hours ?? ''} onChange={(e) => set('actual_hours', e.target.value === '' ? null : Number(e.target.value))} /></Field>
      <Field label="Actual expenses"><MoneyInput value={f.actual_expenses_cents} onChange={(v) => set('actual_expenses_cents', v)} /></Field>
      <Field label="Reason / notes" className="col-span-2 md:col-span-5"><Input value={f.reason ?? ''} onChange={(e) => set('reason', e.target.value)} /></Field>
      <div className="flex items-end"><Button size="sm" variant="outline" onClick={() => m.update('pricing_records', rec.id, f, 'Saved')}>Save</Button></div>
    </div>
  )
}
