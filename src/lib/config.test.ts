// Missing or placeholder configuration must never connect anywhere: the app falls back to Demo Mode.
import { describe, it, expect, vi } from 'vitest'
import { resolveBackend } from './config'
import { setTimeZone, TZ } from './dates'
import { setMoneyFormat, formatMoney } from './money'

describe('backend configuration', () => {
  it('runs in Demo Mode when nothing is configured', () => {
    expect(resolveBackend(undefined, undefined)).toBeNull()
    expect(resolveBackend('', '')).toBeNull()
    expect(resolveBackend('   ', '   ')).toBeNull()
  })
  it('needs both the URL and the key', () => {
    expect(resolveBackend('https://abcd.supabase.co', '')).toBeNull()
    expect(resolveBackend('', 'some-key')).toBeNull()
  })
  it('ignores the .env.example placeholders', () => {
    expect(resolveBackend('https://YOUR-PROJECT-REF.supabase.co', 'your-anon-or-publishable-key')).toBeNull()
    expect(resolveBackend('https://abcd.supabase.co', 'your-anon-or-publishable-key')).toBeNull()
  })
  it('rejects malformed or insecure URLs', () => {
    expect(resolveBackend('not a url', 'k')).toBeNull()
    expect(resolveBackend('http://abcd.supabase.co', 'k')).toBeNull() // plain http only for a local Supabase
    expect(resolveBackend('https://user:pw@abcd.supabase.co', 'k')).toBeNull()
    expect(resolveBackend('javascript:alert(1)', 'k')).toBeNull()
  })
  it('accepts a real-looking project or a local Supabase', () => {
    expect(resolveBackend('https://abcd.supabase.co/', ' key ')).toEqual({ url: 'https://abcd.supabase.co', anonKey: 'key' })
    expect(resolveBackend('http://127.0.0.1:54321', 'k')).toEqual({ url: 'http://127.0.0.1:54321', anonKey: 'k' })
  })
  it('has no built-in default project: an empty environment gives Demo Mode', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '')
    const db = await import('./db')
    expect(db.MODE).toBe('local')
    expect(db.IS_DEMO).toBe(true)
    expect(db.supabase).toBeNull()
    vi.unstubAllEnvs()
  })
})

describe('regional settings fall back safely', () => {
  it('unknown time zones fall back to UTC', () => {
    setTimeZone('Mars/Olympus_Mons')
    expect(TZ).toBe('UTC')
    setTimeZone('')
    expect(TZ).toBe('UTC')
    setTimeZone('Europe/London')
    expect(TZ).toBe('Europe/London')
    setTimeZone('America/New_York')
  })
  it('currency and locale come from Settings, with a safe fallback', () => {
    setMoneyFormat('EUR', 'de-DE')
    expect(formatMoney(123456)).toMatch(/1\.234,56\s?€/)
    setMoneyFormat('NOT-A-CODE', 'xx-invalid-locale-zz')
    expect(formatMoney(123456)).toBe('$1,234.56')
    setMoneyFormat(undefined, undefined)
    expect(formatMoney(5000, undefined, { whole: true })).toBe('$50')
  })
})
