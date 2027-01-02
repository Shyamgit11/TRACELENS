import clsx from 'clsx'
import { Box, Map as MapIcon, Minus, Plus, RotateCcw, RotateCw, ScanSearch } from 'lucide-react'
import { Component, lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { TopologyMap } from '../components/TopologyMap'
import { SimulatedTag } from '../components/ui'
import { useLiveState } from '../hooks/useLive'
import { useMedia, useOnScreen } from '../hooks/useMedia'
import { useStored } from '../hooks/useStored'
import type { Topology } from '../types'
import { time } from '../utils/format'
import { buildScene, type Detected } from './model'
import type { SceneHandle } from './Scene'

const Scene = lazy(() => import('./Scene'))

let supported: boolean | undefined
function hasWebGL() {
  if (supported === undefined) {
    try {
      const gl = document.createElement('canvas').getContext('webgl2')
      supported = Boolean(gl)
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    } catch {
      supported = false
    }
  }
  return supported
}

/** If the 3D part fails for any reason, the flat map takes its place and nothing else is lost. */
class Guard extends Component<{ onError: () => void; children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onError()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

export const STALE_AFTER = 45_000

interface Props {
  data: Topology
  /** Length of the observed window, for requests per second. */
  seconds: number
  updatedAt: number
  /** False for a fixed range in the past, where old readings are what was asked for. */
  live?: boolean
  selected?: string | null
  onSelect: (id: string | null) => void
  /** Affected services in the order their first anomaly was detected. */
  order?: Detected[]
  focus?: string[]
  inset?: [number, number]
  className?: string
  legend?: boolean
  children?: ReactNode
}

export function Constellation({ data, seconds, updatedAt, live = true, selected = null, onSelect, order, focus, inset, className, legend = true, children }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const handle = useRef<SceneHandle>(null)
  const visible = useOnScreen(box)
  const still = useMedia('(prefers-reduced-motion: reduce)')
  const small = useMedia('(max-width: 767px)')
  const connection = useLiveState()
  const [preferred, setPreferred] = useStored<'3d' | '2d' | null>('tracelens.view', null)
  const [broken, setBroken] = useState(false)
  const possible = !broken && hasWebGL()
  const three = possible && (preferred ?? (small ? '2d' : '3d')) === '3d'
  const key = order?.map((o) => `${o.name}${o.rank}`).join()
  // biome-ignore lint: the list is compared by its contents
  const model = useMemo(() => buildScene(data, seconds, order), [data, seconds, key])
  // Checked on a timer as well: when updates stop, nothing else would draw this again.
  const [now, setNow] = useState(updatedAt)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000)
    return () => clearInterval(timer)
  }, [])
  const stale = live && (connection === 'paused' || now - updatedAt > STALE_AFTER)
  const simulated = data.services.some((s) => s.is_simulated)

  const tool = 'grid size-8 place-items-center text-soft transition-colors hover:bg-raised hover:text-ink'
  return (
    <div ref={box} className={clsx('relative isolate overflow-hidden', className)}>
      {three ? (
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(70%_80%_at_50%_45%,#0d1828_0%,#07090d_75%)]" role="img" aria-label={`Map of ${data.services.length} services. Use the service list to choose one with the keyboard.`}>
          <Guard onError={() => setBroken(true)}>
            <Suspense fallback={<p className="tag absolute inset-0 grid place-items-center">Opening the scene</p>}>
              <Scene model={model} selected={selected} onSelect={onSelect} focus={focus} inset={inset} still={still} visible={visible} stale={stale} onLost={() => setBroken(true)} handle={handle} />
            </Suspense>
          </Guard>
        </div>
      ) : (
        <div className="absolute inset-0 -z-10 overflow-auto p-4 md:grid md:place-items-center" style={{ paddingLeft: inset ? `calc(${inset[0] * 100}% + 1rem)` : undefined, paddingRight: inset ? `calc(${inset[1] * 100}% + 1rem)` : undefined }}>
          <TopologyMap data={data} selected={selected ?? undefined} onSelect={onSelect} order={order?.map((o) => o.name)} />
        </div>
      )}
      {children}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-3" style={{ paddingLeft: inset ? `calc(${inset[0] * 100}% + .75rem)` : undefined, paddingRight: inset ? `calc(${inset[1] * 100}% + .75rem)` : undefined }}>
        <div className="space-y-1.5">
          {simulated && <SimulatedTag />}
          {stale && (
            <p role="status" className="w-fit bg-warn px-2 py-0.5 text-xs font-medium text-page">
              Signal lost. Last readings from {time(updatedAt)}
            </p>
          )}
          {legend && three && <Legend incident={Boolean(order?.length)} />}
        </div>
        <div className="over pointer-events-auto flex shrink-0 border border-line" role="group" aria-label="View controls">
          {three && (
            <>
              <button type="button" className={tool} aria-label="Turn left" title="Turn left" onClick={() => handle.current?.turn(-0.5)}><RotateCcw size={14} /></button>
              <button type="button" className={tool} aria-label="Turn right" title="Turn right" onClick={() => handle.current?.turn(0.5)}><RotateCw size={14} /></button>
              <button type="button" className={tool} aria-label="Zoom in" title="Zoom in" onClick={() => handle.current?.zoom(0.75)}><Plus size={14} /></button>
              <button type="button" className={tool} aria-label="Zoom out" title="Zoom out" onClick={() => handle.current?.zoom(1.33)}><Minus size={14} /></button>
              <button type="button" className={tool} aria-label="Show everything" title="Show everything" onClick={() => handle.current?.reset()}><ScanSearch size={14} /></button>
            </>
          )}
          {possible && (
            <button type="button" className={clsx(tool, 'w-auto grid-flow-col gap-1.5 border-l border-line px-2.5 text-xs')} onClick={() => setPreferred(three ? '2d' : '3d')}>
              {three ? <MapIcon size={14} /> : <Box size={14} />}
              {three ? 'Flat map' : '3D view'}
            </button>
          )}
          {!possible && <span className="px-2.5 py-1.5 text-xs text-soft">3D is not available here</span>}
        </div>
      </div>
    </div>
  )
}

function Legend({ incident }: { incident: boolean }) {
  return (
    <details className="pointer-events-auto max-w-sm text-xs text-soft">
      <summary className="w-fit cursor-pointer hover:text-ink">How to read this</summary>
      <ul className="over mt-1.5 space-y-0.5 border border-line p-3">
        <li><b className="font-medium text-ink">Ring:</b> steps away from the service where requests enter</li>
        <li><b className="font-medium text-ink">Height:</b> p95 latency, higher is slower</li>
        <li><b className="font-medium text-ink">Size and lights:</b> request rate. Red lights are failed requests, slow lights are slow answers</li>
        <li><b className="font-medium text-ink">Colour:</b> <span className="text-good">healthy</span>, <span className="text-warn">degraded</span>, <span className="text-bad">down</span>, grey is unknown</li>
        {incident && <li><b className="font-medium text-ink">Waves:</b> affected services, in the order anomalies were detected. The order is not proof of a cause</li>}
        <li>Requests are counted where they arrive. When several services call one, its lights are shared between them.</li>
      </ul>
    </details>
  )
}
