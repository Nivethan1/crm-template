import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, MODE } from './db'

interface AuthState {
  mode: 'supabase' | 'local'
  session: Session | null
  isOwner: boolean
  /** Signed in with the password, but two-factor is set up and the code has not been entered yet. */
  needsMfa: boolean
  ready: boolean
  signOut: () => Promise<void>
  recheck: () => Promise<void>
}

const Ctx = createContext<AuthState>({ mode: MODE, session: null, isOwner: MODE === 'local', needsMfa: false, ready: MODE === 'local', signOut: async () => {}, recheck: async () => {} })

/** Set when the owner arrives from a password-reset email, so Settings → Security can ask for a new password. */
export const RECOVERY_FLAG = 'wcrm:password-recovery'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isOwner, setIsOwner] = useState(MODE === 'local')
  const [needsMfa, setNeedsMfa] = useState(false)
  const [ready, setReady] = useState(MODE === 'local')

  const check = async (s: Session | null) => {
    if (!supabase) return
    if (!s) { setIsOwner(false); setNeedsMfa(false); setReady(true); return }
    // Two-factor: once an authenticator is set up, nothing opens until its code is entered (the database
    // enforces the same rule in is_owner(), so skipping this screen does not reveal any data).
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    const mfa = !!aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2'
    setNeedsMfa(mfa)
    if (mfa) { setIsOwner(false); setReady(true); return }
    // Server-enforced: is_owner() compares auth.uid() with the immutable owner id stored in app_owner.
    const { data, error } = await supabase.rpc('is_owner')
    setIsOwner(!error && data === true)
    setReady(true)
  }

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); check(data.session) })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') sessionStorage.setItem(RECOVERY_FLAG, '1')
      setSession(s)
      // Run outside the auth callback: calling Supabase inside it can deadlock.
      setTimeout(() => check(s), 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const signOut = async () => { if (supabase) await supabase.auth.signOut(); setSession(null); setIsOwner(false); setNeedsMfa(false) }

  return <Ctx.Provider value={{ mode: MODE, session, isOwner, needsMfa, ready, signOut, recheck: () => check(session) }}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)
