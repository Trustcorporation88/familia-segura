import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom'
import { rememberInviteCode } from './lib/invite'
import { AuthProvider, useAuth } from './context/AuthContext'
import { CircleProvider, useCircle } from './context/CircleContext'
import { ToastProvider } from './context/ToastContext'
import { TrackerProvider } from './context/TrackerContext'
import { AppShell } from './components/AppShell'
import { FullScreenSpinner, Spinner } from './components/ui'
import { backendConfigured } from './lib/supabase'
import Login from './pages/Login'
import Signup from './pages/Signup'
import Onboarding from './pages/Onboarding'
import CompleteProfile from './pages/CompleteProfile'
import NewPassword from './pages/NewPassword'
import MapPage from './pages/MapPage'
import type { UserProfile } from './lib/types'

const PlacesPage = lazy(() => import('./pages/PlacesPage'))
const HistoryPage = lazy(() => import('./pages/HistoryPage'))
const AlertsPage = lazy(() => import('./pages/AlertsPage'))
const SharePage = lazy(() => import('./pages/SharePage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const AtalhoPage = lazy(() => import('./pages/AtalhoPage'))
const PedidosPage = lazy(() => import('./pages/PedidosPage'))
const PedidoPublico = lazy(() => import('./pages/PedidoPublico'))
const PublicShare = lazy(() => import('./pages/PublicShare'))

function ConfigMissing() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-slate-50 p-6">
      <div className="max-w-md rounded-2xl bg-white p-6 shadow ring-1 ring-slate-200">
        <h1 className="text-xl font-bold">Configuração do servidor ausente</h1>
        <p className="mt-2 text-slate-600">
          Defina as variáveis <code className="rounded bg-slate-100 px-1">VITE_SUPABASE_URL</code> e <code className="rounded bg-slate-100 px-1">VITE_SUPABASE_KEY</code> no arquivo <code className="rounded bg-slate-100 px-1">.env</code> (local) ou em
          Vercel → Settings → Environment Variables, e faça o deploy de novo.
        </p>
      </div>
    </div>
  )
}

/** Link de convite: guarda o código e segue para o cadastro (ou para o círculo, se já estiver logado). */
function InviteLanding() {
  const { code = '' } = useParams()
  rememberInviteCode(code)
  return <Navigate to="/cadastro" replace />
}

function SignedInApp({ profile }: { profile: UserProfile }) {
  return (
    <CircleProvider profile={profile}>
      <CircleGate profile={profile} />
    </CircleProvider>
  )
}

function CircleGate({ profile }: { profile: UserProfile }) {
  const { circle, places, me, myCheckin, ready } = useCircle()
  if (!ready) return <FullScreenSpinner label="Carregando sua família…" />
  if (!circle || !circle.members.includes(profile.uid)) return <Onboarding />

  return (
    <TrackerProvider profile={profile} circleId={circle.id} places={places} sharing={me?.sharing !== false} checkin={myCheckin}>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<MapPage />} />
            <Route path="lugares" element={<PlacesPage />} />
            <Route path="historico" element={<HistoryPage />} />
            <Route path="alertas" element={<AlertsPage />} />
            <Route path="compartilhar" element={<SharePage />} />
            <Route path="ajustes" element={<SettingsPage />} />
            <Route path="atalho" element={<AtalhoPage />} />
            <Route path="pedidos" element={<PedidosPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </TrackerProvider>
  )
}

function Root() {
  const { user, profile, loading, recovery } = useAuth()
  if (loading) return <FullScreenSpinner />
  if (recovery) return <NewPassword />

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/cadastro" element={<Signup />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }

  if (!profile) return <CompleteProfile />
  if (!profile.circleId) return <Onboarding />
  return <SignedInApp profile={profile} />
}

export default function App() {
  if (!backendConfigured) return <ConfigMissing />
  return (
    <BrowserRouter>
      <ToastProvider>
        <Suspense fallback={<FullScreenSpinner />}>
          <Routes>
            {/* Página pública do link temporário: funciona sem login */}
            <Route path="/s/:token" element={<PublicShare />} />
            {/* Pedido de localização por link: a pessoa responde sem conta */}
            <Route path="/l/:token" element={<PedidoPublico />} />
            <Route path="/entrar/:code" element={<InviteLanding />} />
            <Route
              path="*"
              element={
                <AuthProvider>
                  <Root />
                </AuthProvider>
              }
            />
          </Routes>
        </Suspense>
      </ToastProvider>
    </BrowserRouter>
  )
}
