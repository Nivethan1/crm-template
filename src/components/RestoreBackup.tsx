// Restore a "Full JSON export" file. Three plain steps on the page (no pop-up dialogs):
// 1. choose the file → 2. check what is in it → 3. restore. Works with keyboard and screen readers:
// real buttons, a labelled file picker, focus moves to each new step, and results are announced.
import { useEffect, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileUp, TriangleAlert } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import { ALL_TABLES, db, MODE, supabase } from '@/lib/db'
import { parseBackup, backupSummary, type BackupFile } from '@/lib/backup'
import { fmtDateTime } from '@/lib/dates'

type Picked = { name: string; backup: BackupFile; summary: ReturnType<typeof backupSummary> }
type Result = { kind: 'ok' | 'err'; text: string }

export function RestoreBackup() {
  const qc = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const stepRef = useRef<HTMLHeadingElement>(null)
  const chooseRef = useRef<HTMLDivElement>(null)
  const inputId = useId()
  const [picked, setPicked] = useState<Picked | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const cloud = MODE === 'supabase'

  // Cloud restore only works into an empty database, so check first and say so plainly.
  const existing = useQuery({
    queryKey: ['restore-existing'],
    enabled: cloud,
    queryFn: async () => {
      let n = 0
      for (const t of ALL_TABLES) if (t !== 'settings') n += (await db.list(t)).length
      return n
    },
  })
  const blocked = cloud && (existing.data ?? 0) > 0

  useEffect(() => { if (picked || result) stepRef.current?.focus() }, [picked, result])

  const choose = async (f: File | undefined) => {
    if (!f) return
    setResult(null)
    try {
      const { backup, counts } = parseBackup(await f.text(), ALL_TABLES)
      setPicked({ name: f.name, backup, summary: backupSummary(counts) })
    } catch (e) {
      setPicked(null)
      setResult({ kind: 'err', text: `${(e as Error).message} Choose the file made by "Full JSON export".` })
    } finally { if (fileRef.current) fileRef.current.value = '' }
  }

  const restore = async () => {
    if (!picked) return
    setBusy(true)
    try {
      if (cloud) {
        const { error } = await supabase!.rpc('restore_backup', { p: picked.backup })
        if (error) throw new Error(error.message)
      } else {
        for (const t of ALL_TABLES) localStorage.setItem(`wcrm:${t}`, JSON.stringify(Array.isArray(picked.backup.tables[t]) ? picked.backup.tables[t] : []))
      }
      await qc.invalidateQueries()
      setResult({ kind: 'ok', text: `Done. ${picked.summary.total} records were restored from ${picked.name}.` })
      setPicked(null)
    } catch (e) {
      setResult({ kind: 'err', text: `Nothing was changed. ${(e as Error).message}` })
    } finally { setBusy(false) }
  }

  return (
    <Card title="Restore from a backup file">
      <div className="space-y-3 text-sm">
        <ul className="list-disc space-y-1 pl-5 text-zinc-600 dark:text-zinc-400">
          {cloud ? <>
            <li>Use this only to bring your data back into an <strong>empty</strong> CRM, for example after data loss or a move to a new database.</li>
            <li>It is all or nothing: if anything goes wrong, nothing is changed.</li>
          </> : <>
            <li>This <strong>replaces all data in this browser</strong> with the backup.</li>
          </>}
          <li>Your settings come back too. Receipt files are not in backups.</li>
        </ul>

        {blocked ? (
          <p className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Restore is off because your CRM already has {existing.data} records. It only works into an empty CRM, so your current records stay safe. Nothing needs to be done.</span>
          </p>
        ) : !picked && (
          <div ref={chooseRef}>
            <input ref={fileRef} id={inputId} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => choose(e.target.files?.[0])} />
            <Button variant="outline" disabled={busy || (cloud && existing.isLoading)} onClick={() => fileRef.current?.click()}>
              <FileUp aria-hidden className="h-4 w-4" /> Step 1: Choose backup file
            </Button>
            <p className="mt-1 text-xs text-zinc-500">The file is named like <code>website-crm-backup-2026-12-06.json</code>.</p>
          </div>
        )}

        {picked && (
          <section aria-labelledby={`${inputId}-check`} className="rounded-md border border-zinc-200 p-3 dark:border-zinc-700">
            <h4 id={`${inputId}-check`} ref={stepRef} tabIndex={-1} className="font-semibold outline-none">Step 2: Check what will be restored</h4>
            <p className="mt-1 text-zinc-600 dark:text-zinc-400">
              {picked.name}{picked.backup.exported_at ? ` · saved ${fmtDateTime(picked.backup.exported_at)}` : ''}
            </p>
            {picked.summary.total === 0 ? <p className="mt-2">This backup has no records (settings only).</p> : (
              <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-3">
                {picked.summary.items.map((i) => <li key={i.label}>{i.label}: <strong>{i.n}</strong></li>)}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button loading={busy} onClick={restore}>
                Step 3: Restore {picked.summary.total} records
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setPicked(null); setTimeout(() => chooseRef.current?.querySelector('button')?.focus()) }}>Cancel</Button>
            </div>
          </section>
        )}

        <div role="status" aria-live="polite">
          {result && (
            <p ref={picked ? undefined : stepRef} tabIndex={-1} className={`flex gap-2 rounded-md p-3 outline-none ${result.kind === 'ok' ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-200'}`}>
              {result.kind === 'ok' ? <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /> : <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>{result.text}</span>
            </p>
          )}
        </div>
      </div>
    </Card>
  )
}
