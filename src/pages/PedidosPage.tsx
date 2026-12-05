import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Marker, Popup } from 'react-leaflet'
import type { LatLngBoundsExpression } from 'leaflet'
import { ArrowLeft, Check, Copy, ExternalLink, MapPinned, Send, Trash2 } from 'lucide-react'
import { BaseMap, FitBounds } from '../components/map/BaseMap'
import { memberIcon } from '../components/map/icons'
import { Button, Card, PageHeader } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { createLocationRequest, deleteLocationRequest, requestUrl, watchLocationRequests, type LocationRequest } from '../lib/api'
import { firstName, hourMinute, ms, timeAgo } from '../lib/format'
import { openExternal } from '../lib/native'

const DURATIONS = [
  { label: '1 hora', hours: 1 },
  { label: '4 horas', hours: 4 },
  { label: '8 horas', hours: 8 },
  { label: '24 horas', hours: 24 },
]
const GUEST_COLOR = '#0ea5e9'
/** Sem posição nova há este tempo: a página do outro lado provavelmente fechou. */
const LIVE_MS = 2 * 60_000

const displayName = (r: LocationRequest) => r.responderName || r.label || 'Convidado'

function status(r: LocationRequest, now: number): { text: string; tone: 'live' | 'wait' | 'off' } {
  if (ms(r.expiresAt) <= now) return { text: r.updatedAt ? `Expirado · última posição ${timeAgo(r.updatedAt)}` : 'Expirado sem resposta', tone: 'off' }
  if (r.stoppedAt) return { text: `Parou de compartilhar ${timeAgo(r.stoppedAt)}`, tone: 'off' }
  if (r.updatedAt) {
    return ms(r.updatedAt) > now - LIVE_MS
      ? { text: `Compartilhando agora · ${timeAgo(r.updatedAt)}`, tone: 'live' }
      : { text: `Página fechada? Última posição ${timeAgo(r.updatedAt)}`, tone: 'wait' }
  }
  return { text: `Aguardando a pessoa abrir o link · até ${hourMinute(r.expiresAt)}`, tone: 'wait' }
}

export default function PedidosPage() {
  const { profile } = useAuth()
  const toast = useToast()
  const [list, setList] = useState<LocationRequest[]>([])
  const [label, setLabel] = useState('')
  const [hours, setHours] = useState(4)
  const [creating, setCreating] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => (profile ? watchLocationRequests(profile.uid, setList) : undefined), [profile])
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 20_000)
    return () => window.clearInterval(t)
  }, [])

  const withPos = list.filter((r) => r.lat != null && r.lng != null && ms(r.expiresAt) > now)
  const bounds = useMemo<LatLngBoundsExpression | null>(
    () => (withPos.length ? withPos.map((r) => [r.lat!, r.lng!] as [number, number]) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [withPos.map((r) => `${r.id}:${r.lat}:${r.lng}`).join('|')],
  )

  async function create() {
    if (!profile) return
    setCreating(true)
    try {
      const token = await createLocationRequest(label.trim(), hours)
      const url = requestUrl(token)
      const text = `${firstName(profile.name)} pediu sua localização pelo Família Segura. Abra o link, veja o que é enviado e decida:`
      setLabel('')
      if (navigator.share) {
        await navigator.share({ title: 'Pedido de localização', text, url }).catch(() => undefined)
      } else {
        await navigator.clipboard?.writeText(`${text} ${url}`)
        toast.show({ kind: 'success', title: 'Link copiado', body: 'Cole no WhatsApp ou onde quiser.' })
      }
    } catch (e) {
      const tooMany = String((e as { message?: string })?.message ?? '').includes('too_many')
      toast.show({ kind: 'danger', title: 'Não foi possível criar o pedido', body: tooMany ? 'Você já tem 10 pedidos ativos. Apague algum antes.' : undefined })
    } finally {
      setCreating(false)
    }
  }

  async function copy(id: string) {
    await navigator.clipboard?.writeText(requestUrl(id))
    setCopied(id)
    window.setTimeout(() => setCopied(null), 2000)
  }

  async function remove(id: string) {
    if (!confirm('Apagar este pedido? O link para de funcionar e a posição recebida é apagada.')) return
    try {
      await deleteLocationRequest(id)
    } catch {
      toast.show({ kind: 'danger', title: 'Não foi possível apagar' })
    }
  }

  return (
    <>
      <PageHeader
        title="Pedir localização por link"
        subtitle="Para quem não tem o Família Segura"
        action={
          <Link to="/ajustes" className="rounded-xl p-2 text-slate-500 hover:bg-slate-100" aria-label="Voltar">
            <ArrowLeft className="h-5 w-5" />
          </Link>
        }
      />
      <div className="mx-auto max-w-2xl space-y-4 p-4">
        <Card>
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
              <MapPinned className="h-5 w-5" />
            </span>
            <div>
              <p className="font-semibold text-slate-900">Mande um link e a pessoa decide se compartilha</p>
              <p className="mt-0.5 text-sm text-slate-600">
                Ela vê quem pediu, o que é enviado e até quando. A posição chega aqui enquanto a página dela estiver aberta.
              </p>
            </div>
          </div>
          <label className="mt-4 block">
            <span className="text-sm font-semibold text-slate-700">Para quem? (só você vê)</span>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={40}
              placeholder="Ex.: Tia Ana, babá, motorista"
              className="mt-1 w-full rounded-xl bg-slate-100 px-3 py-2.5 text-slate-900 outline-none focus:ring-2 focus:ring-brand-500"
            />
          </label>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {DURATIONS.map((d) => (
              <button
                key={d.hours}
                onClick={() => setHours(d.hours)}
                aria-pressed={hours === d.hours}
                className={`rounded-xl py-2.5 text-sm font-semibold transition ${hours === d.hours ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
              >
                {d.label}
              </button>
            ))}
          </div>
          <Button full className="mt-4" loading={creating} onClick={create}>
            <Send className="h-5 w-5" /> Criar e enviar link
          </Button>
        </Card>

        {withPos.length > 0 && (
          <div className="h-64 overflow-hidden rounded-3xl ring-1 ring-slate-200">
            <BaseMap>
              <FitBounds bounds={bounds} fitKey={withPos.map((r) => r.id).join(',')} bottomInset={24} leftInset={24} />
              {withPos.map((r) => (
                <Marker key={r.id} position={[r.lat!, r.lng!]} icon={memberIcon(displayName(r), GUEST_COLOR, { stale: status(r, now).tone !== 'live' })}>
                  <Popup>
                    <b>{displayName(r)}</b>
                    <br />
                    {timeAgo(r.updatedAt)}
                    {r.accuracy != null && ` · ±${Math.round(r.accuracy)} m`}
                  </Popup>
                </Marker>
              ))}
            </BaseMap>
          </div>
        )}

        {list.length > 0 && (
          <section>
            <h2 className="mb-2 px-1 text-sm font-semibold text-slate-500">Seus pedidos</h2>
            <div className="space-y-2">
              {list.map((r) => {
                const st = status(r, now)
                const expired = ms(r.expiresAt) <= now
                return (
                  <Card key={r.id} className="flex items-center gap-3 !p-3">
                    <span
                      className={`h-3 w-3 shrink-0 rounded-full ${st.tone === 'live' ? 'bg-emerald-500' : st.tone === 'wait' ? 'bg-amber-400' : 'bg-slate-300'}`}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {displayName(r)}
                        {r.responderName && r.label && r.label !== r.responderName && <span className="font-normal text-slate-500"> · {r.label}</span>}
                      </p>
                      <p className="truncate text-xs text-slate-500">{st.text}</p>
                    </div>
                    {r.lat != null && r.lng != null && (
                      <button
                        onClick={() => openExternal(`https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}`)}
                        className="rounded-xl p-2.5 text-brand-600 hover:bg-brand-50"
                        aria-label={`Abrir posição de ${displayName(r)} no Google Maps`}
                      >
                        <ExternalLink className="h-5 w-5" />
                      </button>
                    )}
                    {!expired && (
                      <button onClick={() => copy(r.id)} className="rounded-xl p-2.5 text-slate-500 hover:bg-slate-100" aria-label="Copiar link">
                        {copied === r.id ? <Check className="h-5 w-5 text-emerald-600" /> : <Copy className="h-5 w-5" />}
                      </button>
                    )}
                    <button onClick={() => remove(r.id)} className="rounded-xl p-2.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Apagar pedido">
                      <Trash2 className="h-5 w-5" />
                    </button>
                  </Card>
                )
              })}
            </div>
          </section>
        )}
      </div>
    </>
  )
}
