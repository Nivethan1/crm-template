// All money is stored and computed as integer cents (minor units of the currency chosen in Settings).
// Never use floating point for stored amounts.

export type Cents = number

export function toCents(input: string | number | null | undefined): Cents | null {
  if (input === null || input === undefined) return null
  const s = String(input).replace(/[$€£,\s]/g, '').trim()
  if (s === '') return null
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return null
  const neg = s.startsWith('-')
  const [whole, frac = ''] = s.replace('-', '').split('.')
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2))
  return neg ? -cents : cents
}

export function fromCents(c: Cents | null | undefined): string {
  if (c === null || c === undefined) return ''
  const neg = c < 0
  const abs = Math.abs(c)
  return `${neg ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** Display currency and locale, set from Settings when the app loads (like the time zone). */
export let CURRENCY = 'USD'
export let LOCALE = 'en-US'
export function setMoneyFormat(currency: string | null | undefined, locale: string | null | undefined) {
  // Invalid values fall back to USD / en-US instead of throwing on every amount.
  try { new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }); CURRENCY = currency || 'USD' } catch { CURRENCY = 'USD' }
  try { LOCALE = locale && Intl.NumberFormat.supportedLocalesOf([locale]).length ? locale : 'en-US' } catch { LOCALE = 'en-US' }
}

export function formatMoney(c: Cents | null | undefined, currency: string = CURRENCY, opts: { whole?: boolean } = {}): string {
  if (c === null || c === undefined) return '—'
  return new Intl.NumberFormat(LOCALE, {
    style: 'currency',
    currency,
    minimumFractionDigits: opts.whole ? 0 : 2,
    maximumFractionDigits: opts.whole ? 0 : 2,
  }).format(c / 100)
}

/** Round half away from zero to whole cents. */
export function roundCents(x: number): Cents {
  return x < 0 ? -Math.round(-x) : Math.round(x)
}

/** Apply a rate in basis points (1300 = 13.00%). */
export function applyBasisPoints(amount: Cents, bp: number): Cents {
  return roundCents((amount * bp) / 10000)
}

/** Round a dollar figure to a "nice" quote number (nearest $5 or $25). */
export function niceRound(c: Cents): Cents {
  const step = c >= 100000 ? 2500 : 500
  return Math.round(c / step) * step
}

export interface LineItem {
  description: string
  kind: 'one_time' | 'recurring' | 'domain' | 'third_party'
  qty: number
  unit_cents: Cents
  /** for recurring items: billing period label, e.g. "month" */
  period?: string
}

export interface Totals {
  oneTime: Cents
  recurringMonthly: Cents
  domain: Cents
  thirdParty: Cents
  subtotalDueNow: Cents
  discount: Cents
  tax: Cents
  totalDueNow: Cents
}

/**
 * Totals for quotes/invoices. "Due now" = one-time + domain + third-party (less discount, plus tax).
 * Recurring fees are reported separately and NEVER folded into the immediate amount payable.
 * For invoices, recurring line items ARE the charge for that period, so pass `recurringIsDueNow`.
 */
export function computeTotals(
  items: LineItem[],
  discount: Cents = 0,
  taxBp = 0,
  recurringIsDueNow = false,
): Totals {
  const sum = (k: LineItem['kind']) =>
    items.filter((i) => i.kind === k).reduce((a, i) => a + roundCents(i.qty * i.unit_cents), 0)
  const oneTime = sum('one_time')
  const recurringMonthly = sum('recurring')
  const domain = sum('domain')
  const thirdParty = sum('third_party')
  const subtotalDueNow = oneTime + domain + thirdParty + (recurringIsDueNow ? recurringMonthly : 0)
  const d = Math.min(Math.max(discount, 0), subtotalDueNow)
  const tax = applyBasisPoints(subtotalDueNow - d, taxBp)
  return { oneTime, recurringMonthly, domain, thirdParty, subtotalDueNow, discount: d, tax, totalDueNow: subtotalDueNow - d + tax }
}
