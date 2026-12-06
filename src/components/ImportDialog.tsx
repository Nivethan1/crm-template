import { useMemo, useState } from 'react'
import { Button, Modal, Select, Badge, Table, th, td } from './ui'
import { useMut, useRows, useSettings } from '@/lib/hooks'
import { readSpreadsheet, guessMapping, rowToLead, IMPORT_FIELDS, exportRows, templateRows } from '@/lib/spreadsheet'
import { findDuplicates, mergeLeadFields, blankLead } from '@/lib/leads'
import type { Lead } from '@/lib/types'
import { db } from '@/lib/db'

type Action = 'import' | 'skip' | 'merge'

export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings } = useSettings()
  const { rows: leads } = useRows('leads')
  const m = useMut()
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [file, setFile] = useState<string>('')
  const [headers, setHeaders] = useState<string[]>([])
  const [raw, setRaw] = useState<Record<string, string>[]>([])
  const [map, setMap] = useState<Record<string, string>>({})
  const [actions, setActions] = useState<Record<number, Action>>({})
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ imported: number; merged: number; skipped: number; failed: string[] } | null>(null)

  const parsed = useMemo(() => {
    const seen: Partial<Lead>[] = []
    return raw.map((r, i) => {
      const { lead, errors } = rowToLead(r, map, settings.stages)
      const dupsExisting = lead.business_name ? findDuplicates(lead, leads) : []
      const dupsFile = lead.business_name ? findDuplicates(lead, seen as Lead[]).map((d) => d.reasons) : []
      seen.push({ ...lead, id: `row-${i}` })
      return { i, lead, errors, dupsExisting, dupInFile: dupsFile.length > 0 }
    })
  }, [raw, map, leads, settings.stages])

  const actionFor = (p: (typeof parsed)[number]): Action => actions[p.i] ?? (p.errors.some((e) => e.startsWith('Missing')) || p.dupInFile ? 'skip' : p.dupsExisting.length ? 'skip' : 'import')

  const onFile = async (f: File) => {
    if (f.size > 10 * 1024 * 1024) return m.toast('File too large (max 10 MB)', 'err')
    try {
      const { headers, rows } = await readSpreadsheet(f)
      if (!rows.length) return m.toast('No rows found in the first sheet', 'err')
      setFile(f.name); setHeaders(headers); setRaw(rows.slice(0, 5000)); setMap(guessMapping(headers)); setActions({}); setStep(2)
    } catch (e) { m.toast('Could not read file: ' + (e as Error).message, 'err') }
  }

  const run = async () => {
    setBusy(true)
    const res = { imported: 0, merged: 0, skipped: 0, failed: [] as string[] }
    const toInsert: Partial<Lead>[] = []
    for (const p of parsed) {
      const a = actionFor(p)
      if (a === 'skip') { res.skipped++; continue }
      if (a === 'merge' && p.dupsExisting[0]) {
        const target = p.dupsExisting[0].lead
        const patch = mergeLeadFields(target, p.lead)
        try { if (Object.keys(patch).length) await db.update('leads', target.id, patch); res.merged++ } catch (e) { res.failed.push(`Row ${p.i + 2}: ${(e as Error).message}`) }
        continue
      }
      toInsert.push({ ...blankLead(), source: 'Spreadsheet import', ...p.lead })
    }
    try { await db.insertMany('leads', toInsert as any); res.imported = toInsert.length } catch (e) { res.failed.push((e as Error).message) }
    await m.invalidate('leads')
    setResult(res); setStep(4); setBusy(false)
  }

  const close = () => { setStep(1); setRaw([]); setResult(null); onClose() }
  const counts = parsed.reduce((a, p) => { a[actionFor(p)]++; return a }, { import: 0, skip: 0, merge: 0 } as Record<Action, number>)

  return (
    <Modal open={open} onClose={close} wide="xl" title={`Import leads${file ? ` — ${file}` : ''}`}
      footer={step === 2 ? <><Button variant="ghost" onClick={() => setStep(1)}>Back</Button><Button disabled={!Object.values(map).includes('business_name')} onClick={() => setStep(3)}>Preview</Button></>
        : step === 3 ? <><Button variant="ghost" onClick={() => setStep(2)}>Back</Button><Button loading={busy} onClick={run}>Import {counts.import}, merge {counts.merge}, skip {counts.skip}</Button></>
        : step === 4 ? <Button onClick={close}>Done</Button> : undefined}>
      {step === 1 && (
        <div className="space-y-4">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-zinc-300 p-10 text-center hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900">
            <span className="text-sm font-medium">Choose a CSV or Excel (.xlsx) file</span>
            <span className="mt-1 text-xs text-zinc-500">First sheet, first row = headers. Up to 5,000 rows. Nothing is saved until you confirm.</span>
            <input type="file" className="hidden" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
          <div className="flex gap-2 text-xs"><span className="text-zinc-500">Templates:</span>
            <button className="text-blue-600 hover:underline" onClick={() => exportRows(templateRows(), 'lead-import-template', 'csv')}>CSV</button>
            <button className="text-blue-600 hover:underline" onClick={() => exportRows(templateRows(), 'lead-import-template', 'xlsx', 'Leads')}>Excel</button>
          </div>
        </div>
      )}
      {step === 2 && (
        <div>
          <p className="mb-3 text-sm text-zinc-500">{raw.length} rows found. Check the column mapping (auto-detected):</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {headers.map((h) => (
              <div key={h} className="flex items-center gap-2">
                <span className="w-1/2 truncate text-sm" title={h}>{h} <span className="text-xs text-zinc-400">e.g. {raw[0]?.[h]?.slice(0, 20)}</span></span>
                <Select className="w-1/2" value={map[h]} onChange={(e) => setMap({ ...map, [h]: e.target.value })}>
                  <option value="ignore">— ignore —</option>
                  {IMPORT_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </Select>
              </div>
            ))}
          </div>
          {!Object.values(map).includes('business_name') && <p className="mt-3 text-sm text-red-600">Map a column to “Business name”.</p>}
        </div>
      )}
      {step === 3 && (
        <div>
          <p className="mb-2 text-xs text-zinc-500">Duplicates are matched by normalized business name + location, phone, email and website domain. Existing data is never silently overwritten: “merge” only fills empty fields.</p>
          <Table className="max-h-[50vh] overflow-y-auto">
            <thead><tr><th className={th}>#</th><th className={th}>Business</th><th className={th}>Phone / email</th><th className={th}>Issues</th><th className={th}>Action</th></tr></thead>
            <tbody>
              {parsed.slice(0, 500).map((p) => (
                <tr key={p.i}>
                  <td className={td}>{p.i + 2}</td>
                  <td className={td}>{p.lead.business_name ?? <span className="text-red-600">missing</span>}<div className="text-xs text-zinc-500">{p.lead.location}</div></td>
                  <td className={td + ' text-xs'}>{p.lead.phone}<br />{p.lead.email}</td>
                  <td className={td + ' text-xs'}>
                    {p.errors.map((e) => <div key={e} className="text-red-600">{e}</div>)}
                    {p.dupsExisting.map((d) => <div key={d.lead.id}><Badge color="amber">Duplicate</Badge> {d.lead.business_name} ({d.reasons.join(', ')})</div>)}
                    {p.dupInFile && <Badge color="amber">Repeated in file</Badge>}
                  </td>
                  <td className={td}>
                    <Select className="h-7 w-28 text-xs" value={actionFor(p)} onChange={(e) => setActions({ ...actions, [p.i]: e.target.value as Action })} disabled={!p.lead.business_name}>
                      <option value="import">Import</option><option value="skip">Skip</option>{p.dupsExisting.length > 0 && <option value="merge">Merge</option>}
                    </Select>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          {parsed.length > 500 && <p className="mt-2 text-xs text-zinc-500">Showing first 500 of {parsed.length} rows; all rows use the default action unless changed.</p>}
        </div>
      )}
      {step === 4 && result && (
        <div className="space-y-2 text-sm">
          <p><b>{result.imported}</b> imported, <b>{result.merged}</b> merged into existing leads, <b>{result.skipped}</b> skipped.</p>
          {result.failed.length > 0 && <div className="rounded-md bg-red-50 p-2 text-xs text-red-800 dark:bg-red-950 dark:text-red-200">{result.failed.map((f) => <div key={f}>{f}</div>)}</div>}
        </div>
      )}
    </Modal>
  )
}
