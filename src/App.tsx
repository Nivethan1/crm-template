import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { Layout } from './components/Layout'
import { Login, MfaPrompt } from './pages/Login'
import { Spinner, Button } from './components/ui'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Leads = lazy(() => import('./pages/Leads'))
const Pipeline = lazy(() => import('./pages/Pipeline'))
const Clients = lazy(() => import('./pages/Clients'))
const Outreach = lazy(() => import('./pages/Outreach'))
const CalendarPage = lazy(() => import('./pages/Calendar'))
const Finances = lazy(() => import('./pages/Finances'))
const AITools = lazy(() => import('./pages/AITools'))
const Settings = lazy(() => import('./pages/Settings'))

export default function App() {
  const { mode, session, isOwner, needsMfa, ready, signOut } = useAuth()

  if (!ready) return <Spinner />
  if (mode === 'supabase' && !session) return <Login />
  if (mode === 'supabase' && needsMfa) return <MfaPrompt />
  if (mode === 'supabase' && !isOwner)
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-sm text-center">
          <h1 className="text-lg font-semibold">Not authorized</h1>
          <p className="mt-2 text-sm text-zinc-500">This account is not the registered owner of this Website CRM. Access to business data is blocked by the database.</p>
          <Button className="mt-4" onClick={signOut}>Sign out</Button>
        </div>
      </div>
    )

  return (
    <Layout>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/leads" element={<Leads />} />
          <Route path="/pipeline" element={<Pipeline />} />
          <Route path="/clients" element={<Clients />} />
          <Route path="/outreach" element={<Outreach />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/finances" element={<Finances />} />
          <Route path="/ai" element={<AITools />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Layout>
  )
}
