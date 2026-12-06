import { useEffect, useState } from 'react'
import { supabase } from '@/lib/db'
import { useAuth } from '@/lib/auth'
import { Button, Input, Field } from '@/components/ui'

export function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<{ t: string; err?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) { setMsg({ t: 'Sign-in failed. Check your email and password.', err: true }); setBusy(false); return }
    // If two-factor is set up, the app now shows the code screen (MfaPrompt) before anything else.
    setBusy(false)
  }

  const reset = async () => {
    if (!supabase || !email) { setMsg({ t: 'Enter your email first.', err: true }); return }
    await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin + '/settings' })
    setMsg({ t: 'If this is the owner account, a password reset email has been sent.' })
  }

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-5 flex items-center gap-2">
          <img src="/favicon.svg" className="h-7 w-7" alt="" />
          <div><div className="font-semibold">CRM Template</div><div className="text-xs text-zinc-500">Private — owner access only</div></div>
        </div>
        <form onSubmit={signIn} className="space-y-3">
          <Field label="Email"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          <Button className="w-full" loading={busy} type="submit">Sign in</Button>
          <button type="button" onClick={reset} className="w-full text-center text-xs text-zinc-500 hover:underline">Forgot password?</button>
        </form>
        {msg && <p className={`mt-3 text-xs ${msg.err ? 'text-red-600' : 'text-zinc-600'}`}>{msg.t}</p>}
        <p className="mt-5 text-[11px] text-zinc-400">Public registration is disabled. Unauthorized accounts cannot read any data.</p>
      </div>
    </div>
  )
}

/** Second sign-in step: shown whenever two-factor is set up and this session has not entered a code yet. */
export function MfaPrompt() {
  const { signOut, recheck } = useAuth()
  const [factorId, setFactorId] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    supabase?.auth.mfa.listFactors().then(({ data }) => setFactorId(data?.totp?.[0]?.id ?? null))
  }, [])
  const verify = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !factorId) return
    setBusy(true); setMsg('')
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, '') })
    setBusy(false)
    if (error) { setMsg('That code did not work. Check the time on your phone and try the newest code.'); return }
    await recheck()
  }
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 font-semibold">Two-factor sign-in</div>
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">Enter the 6-digit code from your authenticator app.</p>
        <form onSubmit={verify} className="space-y-3">
          <Field label="Authenticator code"><Input inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} required /></Field>
          <Button className="w-full" loading={busy} disabled={!factorId} type="submit">Verify</Button>
          <button type="button" onClick={signOut} className="w-full text-center text-xs text-zinc-500 hover:underline">Sign out</button>
        </form>
        {msg && <p className="mt-3 text-xs text-red-600">{msg}</p>}
      </div>
    </div>
  )
}
