// Which backend the app talks to. There is deliberately NO built-in default project: without both values
// configured (and not the .env.example placeholders) the app runs in Demo Mode, entirely in the browser.

export interface BackendConfig { url: string; anonKey: string }

const PLACEHOLDER = /YOUR-PROJECT|your-anon|your-publishable|example\.(com|org|net)|changeme/i

/** A Supabase URL we are willing to connect to: https anywhere, or http only for a local Supabase on this machine. */
function validUrl(u: string): boolean {
  try {
    const x = new URL(u)
    if (x.username || x.password || x.search || x.hash) return false
    if (x.protocol === 'https:') return true
    return x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)
  } catch {
    return false
  }
}

/** Cloud mode only when the URL and the anon/publishable key are both present, valid and not placeholders. */
export function resolveBackend(url: string | undefined | null, anonKey: string | undefined | null): BackendConfig | null {
  const u = (url ?? '').trim().replace(/\/+$/, '')
  const k = (anonKey ?? '').trim()
  if (!u || !k) return null
  if (PLACEHOLDER.test(u) || PLACEHOLDER.test(k)) return null
  if (!validUrl(u)) return null
  return { url: u, anonKey: k }
}
