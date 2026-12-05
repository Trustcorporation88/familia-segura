import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Clock, EyeOff, MapPin, ShieldCheck, Square, UserRound } from 'lucide-react'
import { Button, FullScreenSpinner } from '../components/ui'
import { getLocationRequest, stopLocationRequest, submitLocationRequest, type PublicLocationRequest } from '../lib/api'
import { firstName, hourMinute } from '../lib/format'

/** Intervalo mínimo entre envios (o servidor também limita a 1 a cada 5 s). */
const SEND_EVERY_MS = 10_000

type Phase = 'idle' | 'asking' | 'sharing' | 'denied' | 'error' | 'stopped'

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900">
        <span className="text-brand-600">{icon}</span>
        {title}
      </h2>
      <div className="mt-2 text-sm text-slate-600">{children}</div>
    </section>
  )
}

/**
 * Página pública do pedido de localização. A pessoa vê quem pediu, o que será
 * enviado e até quando ANTES de qualquer pedido de permissão do navegador.
 */
export default function PedidoPublico() {
  const { token = '' } = useParams()
  const [req, setReq] = useState<PublicLocationRequest | null | undefined>(undefined)
  const [name, setName] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [lastSent, setLastSent] = useState<Date | null>(null)
  const [accuracy, setAccuracy] = useState<number | null>(null)
  const watchId = useRef<number | null>(null)
  const lastSendAt = useRef(0)
  const sending = useRef(false)

  useEffect(() => {
    getLocationRequest(token).then(setReq).catch(() => setReq(null))
  }, [token])

  // Saiu da página: o navegador para o GPS.
  useEffect(() => () => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current)
  }, [])

  function clearWatch() {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current)
    watchId.current = null
  }

  function start() {
    if (!('geolocation' in navigator)) {
      setPhase('error')
      return
    }
    setPhase('asking')
    lastSendAt.current = 0
    watchId.current = navigator.geolocation.watchPosition(
      async (pos) => {
        setPhase((p) => (p === 'stopped' ? p : 'sharing'))
        setAccuracy(Math.round(pos.coords.accuracy))
        if (sending.current || Date.now() - lastSendAt.current < SEND_EVERY_MS) return
        sending.current = true
        lastSendAt.current = Date.now()
        try {
          const r = await submitLocationRequest(token, name, pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy)
          if (r === 'parado') {
            clearWatch()
            setPhase('stopped')
          } else if (r === 'ok') {
            setLastSent(new Date())
          }
        } catch {
          // Link venceu durante o compartilhamento.
          clearWatch()
          setReq(null)
        } finally {
          sending.current = false
        }
      },
      (err) => {
        clearWatch()
        setPhase(err.code === err.PERMISSION_DENIED ? 'denied' : 'error')
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    )
  }

  async function stop() {
    clearWatch()
    setPhase('stopped')
    try {
      await stopLocationRequest(token)
    } catch {
      /* Mesmo sem rede, o envio já parou neste aparelho. */
    }
  }

  if (req === undefined) return <FullScreenSpinner label="Abrindo pedido…" />

  if (!req) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-slate-50 p-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-200 text-slate-500">
          <Clock className="h-7 w-7" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-slate-900">Este pedido expirou</h1>
        <p className="mt-1 max-w-xs text-slate-600">Nenhuma localização é enviada por este link. Quem pediu pode gerar um novo.</p>
        <Link to="/login" className="mt-6 font-semibold text-brand-700 hover:underline">Conhecer o Família Segura</Link>
      </div>
    )
  }

  const who = firstName(req.requesterName) || 'Alguém'
  const stoppedBefore = req.stopped && phase === 'idle'

  return (
    <div className="min-h-[100dvh] bg-slate-50 pb-10">
      <div className="mx-auto max-w-md space-y-4 p-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200">
          <ShieldCheck className="h-4 w-4 text-brand-600" /> Família Segura · pedido de localização
        </div>

        <header>
          <h1 className="text-2xl font-bold leading-tight text-slate-900">{who} pediu para ver sua localização</h1>
          <p className="mt-1 text-sm text-slate-500">Você decide. Nada é enviado antes de você tocar no botão abaixo.</p>
        </header>

        {phase === 'sharing' || phase === 'asking' ? (
          <section className="rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-200" aria-live="polite">
            <p className="flex items-center gap-2 font-semibold text-emerald-900">
              <span className="relative flex h-3 w-3">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500" />
              </span>
              {phase === 'asking' ? 'Aguardando o GPS…' : `Compartilhando com ${who}`}
            </p>
            <p className="mt-1 text-sm text-emerald-900">
              {lastSent ? `Última atualização às ${lastSent.toLocaleTimeString('pt-BR')}` : 'Enviando a primeira posição…'}
              {accuracy != null && ` · precisão de ±${accuracy} m`}
            </p>
            <p className="mt-1 text-xs text-emerald-800">Mantenha esta página aberta. Se fechar ou bloquear a tela, o envio para.</p>
            <Button variant="danger" full className="mt-3" onClick={stop}>
              <Square className="h-4 w-4" /> Parar de compartilhar
            </Button>
          </section>
        ) : phase === 'stopped' || stoppedBefore ? (
          <section className="rounded-2xl bg-slate-100 p-4 ring-1 ring-slate-200">
            <p className="font-semibold text-slate-900">Compartilhamento encerrado</p>
            <p className="mt-1 text-sm text-slate-600">Nenhuma posição nova é enviada. {who} vê só a última posição até o pedido vencer.</p>
          </section>
        ) : (
          <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
            <label className="block">
              <span className="text-sm font-semibold text-slate-700">Seu nome (opcional)</span>
              <span className="mt-1 flex items-center gap-2 rounded-xl bg-slate-100 px-3">
                <UserRound className="h-4 w-4 text-slate-400" />
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  placeholder={req.responderName ?? 'Como quer aparecer'}
                  className="w-full bg-transparent py-2.5 text-slate-900 outline-none"
                />
              </span>
            </label>
            <Button full onClick={start}>
              <MapPin className="h-5 w-5" /> {req.sharing ? 'Continuar compartilhando' : 'Compartilhar minha localização'}
            </Button>
            <p className="text-center text-xs text-slate-500">Depois do toque, o navegador pergunta se você permite. Você pode recusar.</p>
            {phase === 'denied' && (
              <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                A localização foi bloqueada no navegador. Para permitir: toque no ícone ao lado do endereço do site → Permissões → Localização → Permitir. Depois toque no botão de novo.
              </p>
            )}
            {phase === 'error' && (
              <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-900">
                Não foi possível obter o GPS. Verifique se a localização do aparelho está ligada e tente de novo.
              </p>
            )}
          </section>
        )}

        <Section icon={<MapPin className="h-5 w-5" />} title="O que será enviado">
          <ul className="list-disc space-y-1 pl-5">
            <li>Latitude e longitude, e a precisão do GPS.</li>
            <li>O nome que você digitar (se digitar).</li>
            <li>
              Só <b>enquanto esta página estiver aberta</b>, até <b>{hourMinute(req.expiresAt)}</b> ou até você tocar em <b>Parar</b>.
            </li>
            <li>Fica guardada só a <b>última posição</b>, sem histórico de trajeto.</li>
          </ul>
        </Section>

        <Section icon={<EyeOff className="h-5 w-5" />} title="O que não coletamos">
          <ul className="list-disc space-y-1 pl-5">
            <li>Não guardamos seu endereço IP nem dados do aparelho (modelo, memória, processador).</li>
            <li>Não criamos identificadores nem acompanhamos você depois que a página fecha.</li>
            <li>Você não precisa criar conta nem instalar nada.</li>
          </ul>
        </Section>

        <Section icon={<UserRound className="h-5 w-5" />} title="Quem vê">
          Só <b>{req.requesterName || who}</b>, que gerou este link. Não aparece para mais ninguém e o link para de funcionar sozinho às{' '}
          {hourMinute(req.expiresAt)}.
        </Section>

        <p className="px-1 text-xs text-slate-500">
          Para tirar a permissão depois: toque no ícone ao lado do endereço do site → Permissões (ou Configurações do site) → Localização → Bloquear ou Perguntar.
        </p>
      </div>
    </div>
  )
}
