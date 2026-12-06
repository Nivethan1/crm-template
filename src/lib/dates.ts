import { addDays, differenceInCalendarDays, format, parseISO, isValid, addMonths } from 'date-fns'
import { formatInTimeZone, toZonedTime, fromZonedTime } from 'date-fns-tz'

// Business dates (due dates, renewal dates) are stored as plain 'yyyy-MM-dd' strings interpreted in the
// owner's time zone (Settings → Business; default UTC). Instants (call times, event starts) are stored as UTC ISO strings
// and displayed in the owner's time zone, so daylight-saving changes are handled by the tz database.

export let TZ = 'UTC'
/** Unknown or empty zones fall back to UTC instead of breaking every date on screen. */
export function setTimeZone(tz: string | null | undefined) {
  try { new Intl.DateTimeFormat('en', { timeZone: tz || 'UTC' }); TZ = tz || 'UTC' } catch { TZ = 'UTC' }
}
/** The owner's preferred date format (Settings → Business), used wherever a full date is shown. */
export let DATE_FMT = 'MMM d, yyyy'
export function setDateFormat(f: string) { DATE_FMT = f || 'MMM d, yyyy' }

export function today(tz = TZ): string { return formatInTimeZone(new Date(), tz, 'yyyy-MM-dd') }
export function nowIso(): string { return new Date().toISOString() }

/** Parse a business date. A full ISO instant (e.g. created_at) is first converted to its day in the owner's
 *  time zone, so a late-evening local time is not shown as the next (UTC) day. */
export function parseDay(d: string): Date {
  const day = d.length > 10 && d.includes('T') ? dayOf(d) : d.slice(0, 10)
  return parseISO(day)
}
export function addDaysStr(d: string, n: number): string { return format(addDays(parseDay(d), n), 'yyyy-MM-dd') }
export function addMonthsStr(d: string, n: number): string { return format(addMonths(parseDay(d), n), 'yyyy-MM-dd') }
export function daysBetween(from: string, to: string): number { return differenceInCalendarDays(parseDay(to), parseDay(from)) }

export function addBusinessDays(d: string, n: number): string {
  let date = parseDay(d)
  let added = 0
  while (added < n) {
    date = addDays(date, 1)
    const wd = date.getDay()
    if (wd !== 0 && wd !== 6) added++
  }
  return format(date, 'yyyy-MM-dd')
}

export function fmtDay(d: string | null | undefined, pattern = DATE_FMT): string {
  if (!d) return '—'
  const p = parseDay(d)
  return isValid(p) ? format(p, pattern) : '—'
}

export function fmtDateTime(iso: string | null | undefined, tz = TZ): string {
  if (!iso) return '—'
  try { return formatInTimeZone(new Date(iso), tz, `${DATE_FMT} h:mm a`) } catch { return '—' }
}

/** 'HH:mm' (24-hour) → '9:00 AM'. Sorting uses the 24-hour form so 9 AM comes before 10 AM. */
export function clock(hhmm: string | null | undefined): string {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return ''
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

export function fmtTime(iso: string, tz = TZ): string { return formatInTimeZone(new Date(iso), tz, 'h:mm a') }

/** The local calendar day (owner time zone) of an instant. */
export function dayOf(iso: string, tz = TZ): string { return formatInTimeZone(new Date(iso), tz, 'yyyy-MM-dd') }

/** Convert a local 'yyyy-MM-ddTHH:mm' (owner tz) to a UTC ISO instant. */
export function localToIso(local: string, tz = TZ): string { return fromZonedTime(local, tz).toISOString() }
/** Convert a UTC ISO instant to a 'yyyy-MM-ddTHH:mm' value for <input type="datetime-local">. */
export function isoToLocal(iso: string, tz = TZ): string { return format(toZonedTime(new Date(iso), tz), "yyyy-MM-dd'T'HH:mm") }

export function relDays(d: string | null | undefined): string {
  if (!d) return ''
  const n = daysBetween(today(), d)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n === -1) return 'yesterday'
  return n > 0 ? `in ${n} days` : `${-n} days ago`
}
