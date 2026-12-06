import { useEffect, useState } from 'react'
import { MODE, supabase } from './db'
import type { AppSettings } from './settings'

/** true / false once known; null while loading or in local mode. */
export function useMfaOn() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => { if (MODE === 'supabase') supabase?.auth.mfa.listFactors().then(({ data }) => setOn((data?.totp?.length ?? 0) > 0)) }, [])
  return on
}

/** Things the owner still needs to set up (shown in Settings and on the dashboard until done). */
export function setupItems(s: AppSettings, mfaOn: boolean | null) {
  return [
    { ok: !!s.owner_name.trim() && !!s.business_name.trim(), label: 'Your name and business name', tab: 'business' },
    { ok: !!s.business_address.trim(), label: 'Business mailing address (anti-spam laws such as CASL and CAN-SPAM require it in sales emails)', tab: 'business' },
    { ok: !!s.payment_email.trim(), label: 'Payment email (shown on invoices so clients can pay)', tab: 'billing' },
    { ok: s.tax.confirmed, label: 'Confirm your sales-tax status', tab: 'billing' },
    ...(MODE === 'supabase' ? [{ ok: mfaOn !== false, label: 'Turn on two-factor sign-in', tab: 'security' }] : []),
  ]
}
