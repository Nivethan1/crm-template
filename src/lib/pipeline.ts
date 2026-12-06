import type { Activity, Lead, Quote } from './types'
import { dayOf, daysBetween } from './dates'

/** The day each lead entered its current stage: its latest stage change, or the day it was added. */
export function stageSinceMap(leads: Lead[], activities: Pick<Activity, 'kind' | 'lead_id' | 'subject' | 'occurred_at'>[]): Map<string, string> {
  const last = new Map<string, string>()
  for (const a of activities) {
    if (a.kind !== 'stage_change' || !a.lead_id) continue
    const prev = last.get(a.lead_id)
    if (!prev || a.occurred_at > prev) last.set(a.lead_id, a.occurred_at)
  }
  return new Map(leads.map((l) => [l.id, dayOf(last.get(l.id) ?? l.created_at)]))
}

/** A lead is "stuck" when it has sat in an open stage for this many days with no follow-up booked. */
export const STUCK_DAYS = 14
export function isStuck(l: Pick<Lead, 'next_follow_up'>, since: string, on: string): boolean {
  return !l.next_follow_up && daysBetween(since, on) >= STUCK_DAYS
}

const PRIO = { high: 0, medium: 1, low: 2 } as Record<string, number>
/** Card order within a column: overdue follow-ups first (oldest first), then due today/soon,
 *  then priority, then score. */
export function pipelineOrder(on: string, score: (l: Lead) => number) {
  return (a: Lead, b: Lead) => {
    const ad = a.next_follow_up && a.next_follow_up <= on ? a.next_follow_up : null
    const bd = b.next_follow_up && b.next_follow_up <= on ? b.next_follow_up : null
    if (!!ad !== !!bd) return ad ? -1 : 1
    if (ad && bd && ad !== bd) return ad < bd ? -1 : 1
    const ap = PRIO[a.priority] ?? 1, bp = PRIO[b.priority] ?? 1
    if (ap !== bp) return ap - bp
    return score(b) - score(a)
  }
}

const QUOTE_RANK: Record<string, number> = { accepted: 0, sent: 1, draft: 2, declined: 3, expired: 4 }
/** The quote worth showing on a lead's card: accepted, then sent, then draft (newest first within each). */
export function relevantQuote(quotes: Quote[]): Quote | undefined {
  return [...quotes].sort((a, b) => (QUOTE_RANK[a.status] ?? 9) - (QUOTE_RANK[b.status] ?? 9) || (a.created_at < b.created_at ? 1 : -1))[0]
}
