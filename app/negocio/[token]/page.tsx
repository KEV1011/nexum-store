'use client'

import { use, useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, Bell, RefreshCw, Search, ShoppingBag, Truck, Wifi, WifiOff } from 'lucide-react'

import { ZipaLoading } from '../../ZipaLogo'
import { BACKEND_URL, BACKEND_WS as WS_URL } from '../../backend'
import { formatCOP } from '../../moneda'
import { BOTON, CONTENEDOR, ESTADO, TARJETA } from '../../ui'
import { PANTALLAS, pantallaDeInicio, puedeVer } from '../acceso'
import { operacionDe } from '../perfil-operacion'
import { coincide, nombreDelDia, porDia, repartir, resumenDeHoy, type Columna } from '../tablero-pedidos'
import { OpcionesImpresora, useImpresora } from './Impresora'
import { InstalarApp } from './InstalarApp'
import { PortalShell } from './PortalShell'
import { FilaPedido, TarjetaPedido, tiqueteDe, hora, type AccionPedido, type ClientOrder } from './TarjetaPedido'
import { useAcceso } from './useAcceso'
import { useOrderAlert } from './useOrderAlert'

interface ApiResponse {
  /**
   * `pagoPendienteDesde` (ISO) viene cuando el local debe su plan. Sigue en la
   * app con su carta, pero los pedidos a domicilio los compra un repartidor de
   * ZIPA y NO llegan a esta pantalla. Sin el aviso, el dueño vería el portal
   * vacío y creería que dejaron de pedirle.
   */
  business?: { name: string; token: string; pagoPendienteDesde?: string | null }
}

// ─── Toast ────────────────────────────────────────────────────────────────────

function Toast({ order, onDismiss }: { order: ClientOrder; onDismiss: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDismiss, 4000)
    return () => clearTimeout(t)
  }, [onDismiss])

  return (
    <div className="fixed bottom-24 right-4 z-50 lg:bottom-6 max-w-xs w-full bg-white border-2 border-amber-300 rounded-2xl shadow-xl p-4 animate-slide-in">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center shrink-0">
          <Bell className="w-4 h-4 text-amber-700" />
        </div>
        <div className="min-w-0">
          <p className="font-bold text-slate-900 text-sm">¡Nuevo pedido!</p>
          <p className="text-xs text-slate-500 mt-0.5">
            #{order.orderRef} · {formatCOP(order.total)}
          </p>
          <p className="text-xs text-slate-400 truncate">{order.deliveryAddress}</p>
        </div>
      </div>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

type Tab = 'curso' | 'camino' | 'terminados'

export default function PortalDashboard({
  params,
}: {
  // Next 15+: params llega como Promise incluso en client components; hay que
  // desenvolverlo con `use()`. Leerlo como objeto plano daba `token: undefined`
  // en el primer render → fetch a `/business/undefined/orders` (404 fantasma)
  // antes de que el valor real llegara.
  params: Promise<{ token: string }>
}) {
  const { token } = use(params)
  const router = useRouter()
  // Quién abrió el enlace. La cocina y el mesero no tienen esta pantalla (los
  // pedidos del día son de la caja y del dueño): se les lleva a la suya en
  // vez de enseñarles un «no tienes permiso».
  const { acceso, cargando: cargandoAcceso } = useAcceso(token)
  const rol = acceso?.rol ?? null
  const otraPantalla = rol !== null && !puedeVer(rol, 'pedidos')
  useEffect(() => {
    if (rol && otraPantalla) {
      router.replace(`/negocio/${token}${PANTALLAS[pantallaDeInicio(rol)].ruta}`)
    }
  }, [rol, otraPantalla, router, token])

  const [data, setData] = useState<ApiResponse | null>(null)
  const [clientOrders, setClientOrders] = useState<ClientOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [activeTab, setActiveTab] = useState<Tab>('curso')
  const [wsConnected, setWsConnected] = useState(false)
  const [toast, setToast] = useState<ClientOrder | null>(null)
  const [busqueda, setBusqueda] = useState('')
  const { prefs, cambiar, imprimirTiquete, saleSolo } = useImpresora()
  // El reloj de las tarjetas avanza aunque no llegue nada del servidor.
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [])
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Pedidos que todavía esperan una decisión del negocio. Mientras haya alguno
  // el título de la pestaña parpadea: el aviso no se pierde aunque el dueño se
  // haya alejado del computador justo cuando sonó.
  // Pedido que se quedó sin repartidor tras los reintentos del backend.
  const [sinRepartidor, setSinRepartidor] = useState<string | null>(null)
  const pendientesCount = clientOrders.filter((o) => o.status === 'pending').length
  const { avisarPedido, sonidoBloqueado, activarSonido } = useOrderAlert(pendientesCount)

  // ── REST fetch ──────────────────────────────────────────────────────────────

  const fetchOrders = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true)
    try {
      const [deliveryRes, clientRes] = await Promise.all([
        fetch(`${BACKEND_URL}/business/${token}/orders`, { cache: 'no-store' }),
        fetch(`${BACKEND_URL}/business/${token}/client-orders`, { cache: 'no-store' }),
      ])

      if (deliveryRes.status === 404) {
        // 404 real del backend: este token no existe en ESTA base de datos.
        // Caso típico: probar un enlace de negocio semilla (solo existe en
        // desarrollo local) contra producción.
        setError(
          `El negocio "${token}" no está registrado en este servidor. ` +
          'Los negocios de prueba (semillas) solo existen en desarrollo. ' +
          'Registra tu negocio real y usa el enlace que te entrega el registro.',
        )
        return
      }
      if (!deliveryRes.ok) { setError('Error al cargar los pedidos. Intenta de nuevo.'); return }

      const deliveryJson = await deliveryRes.json() as { success: boolean; data: ApiResponse }
      const deliveryData: ApiResponse = (deliveryJson.data ?? deliveryJson) as ApiResponse

      if (clientRes.ok) {
        const clientJson = await clientRes.json() as { success: boolean; data: ClientOrder[] }
        setClientOrders((clientJson.data ?? clientJson) as ClientOrder[])
      }

      setData(deliveryData)
      setError(null)
      setLastRefresh(new Date())
    } catch {
      setError('No se pudo conectar al servidor.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [token])

  // ── WebSocket ───────────────────────────────────────────────────────────────

  const connectWs = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return

    try {
      const ws = new WebSocket(WS_URL)
      wsRef.current = ws

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'business_auth', token }))
      }

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as Record<string, unknown>
          if (msg['type'] === 'business_auth_ok') {
            setWsConnected(true)
          } else if (msg['type'] === 'new_order') {
            const order = msg['order'] as ClientOrder
            setClientOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)])
            setToast(order)
            setActiveTab('curso')
            avisarPedido(
              '¡Pedido nuevo!',
              `${order.items?.length ?? 0} producto(s) · ${formatCOP(order.total)}`,
            )
          } else if (msg['type'] === 'order_update') {
            // Un cambio de estado, no un pedido nuevo: se refresca la fila
            // sin campana ni salto de pestaña. Es lo que hace que un plato
            // marcado en la cocina aparezca aquí al instante — antes el
            // negocio solo recibía `new_order` y los cambios no llegaban.
            const order = msg['order'] as ClientOrder
            setClientOrders((prev) =>
              prev.some((o) => o.id === order.id)
                // El aviso no trae el PIN ni el nombre (no son para todos los
                // que lo reciben): se conserva lo que ya se sabía.
                ? prev.map((o) => (o.id === order.id ? { ...o, ...order } : o))
                : [order, ...prev],
            )
          } else if (msg['type'] === 'order_no_driver') {
            // El backend insistió 10 minutos y no apareció repartidor. El
            // negocio tiene la comida hecha: es quien debe decidir.
            setSinRepartidor(String(msg['orderRef'] ?? ''))
            avisarPedido(
              'Sin repartidor',
              `No encontramos repartidor para el pedido ${String(msg['orderRef'] ?? '')}.`,
            )
          } else if (msg['type'] === 'business_auth_error') {
            ws.close()
          }
        } catch {
          // ignore malformed messages
        }
      }

      ws.onclose = () => {
        setWsConnected(false)
        wsRef.current = null
        reconnectTimer.current = setTimeout(connectWs, 5000)
      }

      ws.onerror = () => {
        ws.close()
      }
    } catch {
      // ignore connection errors — onclose will trigger reconnect
    }
  }, [token, avisarPedido])

  useEffect(() => {
    // Hasta saber quién es no se pide nada: a la cocina, este pedido le
    // respondería «sin permiso» justo antes de llevarla a su pantalla.
    if (cargandoAcceso || otraPantalla) return
    fetchOrders()
    connectWs()
    const pollInterval = setInterval(() => fetchOrders(), 60_000)

    return () => {
      clearInterval(pollInterval)
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current)
      wsRef.current?.close()
    }
  }, [fetchOrders, connectWs, cargandoAcceso, otraPantalla])

  // ─── Derived ────────────────────────────────────────────────────────────────

  const op = operacionDe(acceso?.categoria)
  const tablero = repartir(clientOrders)
  const hoy = resumenDeHoy(clientOrders)
  const enCurso = tablero.curso.nuevos.length + tablero.curso.haciendo.length + tablero.curso.listos.length

  async function accionar(o: ClientOrder, a: AccionPedido, prepMinutes?: number): Promise<string | null> {
    try {
      const res = await fetch(`${BACKEND_URL}/business/${token}/client-orders/${o.id}/${a}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(a === 'accept' ? { prepMinutes } : {}),
      })
      const json = (await res.json()) as { success: boolean; data?: ClientOrder; error?: string }
      if (!res.ok || !json.success || !json.data) return json.error ?? 'No se pudo completar la acción'
      const nuevo = { ...o, ...json.data }
      setClientOrders((prev) => prev.map((x) => (x.id === o.id ? nuevo : x)))
      if (a === 'accept' && saleSolo('aceptar')) imprimirTiquete(tiqueteDe(nuevo, op))
      return null
    } catch {
      return 'Error de conexión'
    }
  }
  const imprimir = (o: ClientOrder) => imprimirTiquete(tiqueteDe(o, op))

  // La marca dibujándose mientras llega el pedido del día: la misma entrada
  // que el splash de las apps, para que ZIPA se sienta igual en todas partes.
  if (loading || cargandoAcceso || otraPantalla) return <ZipaLoading label="Abriendo tu portal" />

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
        <div className="max-w-sm w-full bg-white border border-red-100 rounded-2xl shadow-sm p-8 text-center">
          <div className="w-14 h-14 mx-auto rounded-full bg-red-50 flex items-center justify-center mb-4">
            <AlertCircle className="w-7 h-7 text-red-500" />
          </div>
          <h1 className="font-bold text-slate-900 text-lg mb-2">Acceso no disponible</h1>
          <p className="text-slate-500 text-sm leading-relaxed">{error}</p>
          {/* Un enlace viejo o mal copiado no puede ser un callejón sin salida:
              con el teléfono del registro se recupera el enlace correcto. */}
          <a href="/negocio"
            className="mt-6 block w-full py-2.5 px-4 bg-emerald-700 text-white rounded-lg text-sm font-medium hover:bg-emerald-800 transition-colors">
            Recuperar mi enlace
          </a>
          <a href="/negocio/registro"
            className="mt-2 block w-full py-2.5 px-4 border border-slate-200 text-slate-600 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors">
            Registrar mi negocio
          </a>
          <button onClick={() => fetchOrders(true)}
            className="mt-2 w-full py-2.5 px-4 border border-slate-200 text-slate-600 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors">
            Reintentar
          </button>
        </div>
      </div>
    )
  }

  if (!data) return null

  const PESTANAS: Array<{ key: Tab; nombre: string; cuantos: number }> = [
    { key: 'curso', nombre: 'En curso', cuantos: enCurso },
    { key: 'camino', nombre: 'En camino', cuantos: tablero.camino.length },
    { key: 'terminados', nombre: 'Terminados', cuantos: tablero.terminados.length },
  ]
  const COLUMNAS: Array<{ key: Columna; titulo: string; vacio: string }> = [
    { key: 'nuevos', titulo: 'Nuevos', vacio: 'Aquí aparecen los pedidos por aceptar.' },
    { key: 'haciendo', titulo: op.preparar.haciendo, vacio: 'Nada en preparación.' },
    { key: 'listos', titulo: 'Listos', vacio: 'Esperan aquí al repartidor.' },
  ]
  const buscados = tablero.terminados.filter((o) => coincide(o, busqueda))
  const tarjeta = (o: ClientOrder) => (
    <TarjetaPedido key={o.id} order={o} op={op} token={token} ahora={ahora} onAccion={accionar} onImprimir={imprimir} />
  )
  const fila = (o: ClientOrder) => <FilaPedido key={o.id} order={o} op={op} token={token} onImprimir={imprimir} />

  return (
    <PortalShell
      token={token}
      activa="pedidos"
      titulo="Pedidos"
      aviso={pendientesCount}
      {...(lastRefresh ? { subtitulo: `Actualizado ${hora(lastRefresh.toISOString())}` } : {})}
      acciones={
        <>
          <span
            title={wsConnected ? 'Los pedidos llegan solos' : 'Reconectando…'}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
              wsConnected ? ESTADO.enCurso : ESTADO.listo
            }`}
          >
            {wsConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{wsConnected ? 'En vivo' : 'Reconectando'}</span>
          </span>
          <OpcionesImpresora prefs={prefs} cambiar={cambiar} cuando="aceptar" etiqueta="Imprimir automáticamente al aceptar" />
          <button onClick={() => fetchOrders(true)} disabled={refreshing} aria-label="Actualizar pedidos" className={BOTON.icono}>
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </>
      }
    >
      {toast && <Toast order={toast} onDismiss={() => setToast(null)} />}

      <div className={`${CONTENEDOR} space-y-5 py-5`}>
        <InstalarApp token={token} compacto />

        {data.business?.pagoPendienteDesde && (
          <div role="status" className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <div className="space-y-1 text-sm">
              <p className="font-semibold">Tu plan está pendiente de pago</p>
              <p>
                Tu local sigue en la app con su carta, pero los pedidos a domicilio los
                está comprando un repartidor de ZIPA en tu mostrador y por eso no
                aparecen aquí. Cuando quede al día, vuelven a llegarte directo.
              </p>
            </div>
          </div>
        )}

        {/* El navegador no deja sonar hasta que el usuario toca la página. Sin
            este aviso, el dueño creería que el portal avisa cuando en realidad
            está mudo. */}
        {sonidoBloqueado && (
          <button
            onClick={() => void activarSonido()}
            className="w-full flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-left hover:bg-amber-100 transition-colors"
          >
            <span className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <Bell className="w-4.5 h-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-amber-900 text-sm">Activar el sonido de pedidos</span>
              <span className="block text-xs text-amber-800/80">
                Tócalo una vez y sonará una campana cada vez que entre un pedido, aunque tengas otra pestaña abierta.
              </span>
            </span>
          </button>
        )}

        {sinRepartidor && (
          <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
            <span className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0">
              <AlertCircle className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-red-900 text-sm">
                Sin repartidor para el pedido {sinRepartidor}
              </p>
              <p className="text-xs text-red-800/80">
                Estuvimos buscando 10 minutos y no apareció ninguno cerca. Puedes
                llevarlo tú o cancelarlo desde el pedido.
              </p>
            </div>
            <button
              onClick={() => setSinRepartidor(null)}
              className="shrink-0 text-xs font-semibold text-red-700 hover:text-red-900"
            >
              Entendido
            </button>
          </div>
        )}

        <dl className={`${TARJETA} grid grid-cols-2 divide-slate-100 sm:grid-cols-4 sm:divide-x`}>
          {[
            ['En curso', String(enCurso)],
            ['En camino', String(tablero.camino.length)],
            ['Entregados hoy', String(hoy.entregados)],
            ['Vendido hoy', formatCOP(hoy.vendido)],
          ].map(([nombre, valor]) => (
            <div key={nombre} className="px-4 py-3">
              <dt className="text-xs text-slate-500">{nombre}</dt>
              <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900 sm:text-2xl">{valor}</dd>
            </div>
          ))}
        </dl>

        <div role="tablist" aria-label="Estado de los pedidos" className="flex gap-1 rounded-xl bg-slate-200/70 p-1">
          {PESTANAS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={activeTab === t.key}
              onClick={() => setActiveTab(t.key)}
              className={`flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-1 text-[13px] font-semibold sm:gap-2 sm:text-sm transition-colors ${
                activeTab === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {t.nombre}
              <span className={`rounded-full px-1.5 text-xs font-bold ${
                t.key === 'curso' && pendientesCount > 0 ? 'bg-amber-400 text-slate-950' : 'bg-slate-200 text-slate-600'
              }`}>
                {t.cuantos}
              </span>
            </button>
          ))}
        </div>

        {activeTab === 'curso' && (enCurso === 0 ? (
          <Vacio icono={ShoppingBag} titulo="Todo al día" texto="Cuando entre un pedido suena una campana y aparece aquí." />
        ) : (
          <div className="grid gap-5 xl:grid-cols-3 xl:items-start">
            {COLUMNAS.map((c) => {
              const lista = tablero.curso[c.key]
              // En el teléfono una columna vacía solo empuja lo que sí hay.
              return (
                <section key={c.key} className={lista.length === 0 ? 'hidden xl:block' : ''}>
                  <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-900">
                    {c.titulo} <span className="font-semibold text-slate-400">{lista.length}</span>
                  </h2>
                  {lista.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">{c.vacio}</p>
                  ) : (
                    <div className="grid gap-3 md:grid-cols-2 md:items-start xl:grid-cols-1">{lista.map(tarjeta)}</div>
                  )}
                </section>
              )
            })}
          </div>
        ))}

        {activeTab === 'camino' && (tablero.camino.length === 0 ? (
          <Vacio icono={Truck} titulo="Nada en camino" texto="Cuando el repartidor recoge un pedido, pasa solo a esta sección." />
        ) : (
          <ul className={`${TARJETA} divide-y divide-slate-100 overflow-hidden`}>{tablero.camino.map(fila)}</ul>
        ))}

        {activeTab === 'terminados' && (
          <div className="space-y-4">
            <label className="relative block">
              <span className="sr-only">Buscar en los pedidos terminados</span>
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={busqueda}
                onChange={(ev) => setBusqueda(ev.target.value)}
                placeholder="Buscar por número, cliente, dirección o producto"
                className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm"
              />
            </label>
            {buscados.length === 0 ? (
              <Vacio
                icono={ShoppingBag}
                titulo={busqueda ? 'Ningún pedido coincide' : 'Todavía no hay pedidos terminados'}
                texto={busqueda ? 'Prueba con el número del pedido o el nombre.' : 'Los entregados y cancelados quedan aquí 30 días.'}
              />
            ) : porDia(buscados).map((d) => (
              <section key={d.dia}>
                <h2 className="mb-2 flex items-baseline justify-between text-sm font-bold text-slate-900 first-letter:uppercase">
                  {nombreDelDia(d.dia)}
                  <span className="text-xs font-medium text-slate-500">
                    {d.pedidos.length} {d.pedidos.length === 1 ? 'pedido' : 'pedidos'}
                  </span>
                </h2>
                <ul className={`${TARJETA} divide-y divide-slate-100 overflow-hidden`}>{d.pedidos.map(fila)}</ul>
              </section>
            ))}
            {!busqueda && buscados.length > 0 && (
              <p className="text-center text-xs text-slate-500">Se guardan 30 días. Lo anterior está en Ventas.</p>
            )}
          </div>
        )}
      </div>
    </PortalShell>
  )
}

function Vacio({ icono: Icono, titulo, texto }: { icono: React.ElementType; titulo: string; texto: string }) {
  return (
    <div className={`${TARJETA} px-6 py-14 text-center`}>
      <Icono className="mx-auto h-9 w-9 text-slate-300" />
      <p className="mt-3 text-sm font-bold text-slate-900">{titulo}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">{texto}</p>
    </div>
  )
}
