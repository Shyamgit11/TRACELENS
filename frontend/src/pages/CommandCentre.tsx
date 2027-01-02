import clsx from 'clsx'
import { AlertTriangle, CheckCircle2, MessageSquare, Rocket, Search, TrendingUp } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Inspector, Register } from '../components/Inspector'
import { type Mark, Trace } from '../components/Trace'
import { Empty, Region, Result, SeverityTag } from '../components/ui'
import { useProject } from '../hooks/useData'
import { useMedia, useWidth } from '../hooks/useMedia'
import { useKeep, useRange } from '../hooks/useRange'
import { useTopology } from '../hooks/useTopology'
import { Constellation } from '../scene/Constellation'
import type { Anomaly, AppEvent, Incident, Overview, Series, Service } from '../types'
import { ago, change, compact, duration, percent, time } from '../utils/format'

const EVENT_ICON: Record<string, typeof Search> = {
  opened: AlertTriangle,
  anomaly: TrendingUp,
  severity: TrendingUp,
  recovered: CheckCircle2,
  status: CheckCircle2,
  investigation: Search,
  deployment: Rocket,
}

function headline(services: Service[]) {
  const named = (status: string) => services.filter((s) => s.status === status).map((s) => s.name)
  const list = (names: string[]) => (names.length > 3 ? `${names.length} services are` : `${new Intl.ListFormat('en').format(names)} ${names.length > 1 ? 'are' : 'is'}`)
  const down = named('down')
  const degraded = named('degraded')
  if (down.length) return <><span className="text-bad">{list(down)} down</span>{degraded.length > 0 && `, ${degraded.length} degraded`}</>
  if (degraded.length) return <span className="text-warn">{list(degraded)} degraded</span>
  const unknown = named('unknown')
  if (unknown.length === services.length) return 'Waiting for the first heartbeat'
  return `All ${services.length - unknown.length} services healthy`
}

/** Change against the period of equal length just before. */
function Delta({ now, before, points }: { now?: number | null; before?: number | null; points?: boolean }) {
  if (points) {
    if (now == null || before == null) return null
    const d = (now - before) * 100
    if (Math.abs(d) < 0.05) return <span className="text-soft">unchanged</span>
    return <span className={d > 0 ? 'text-bad' : 'text-good'}>{`${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} points`}</span>
  }
  const c = change(now, before)
  if (c == null) return null
  return <span className="text-soft">{Math.abs(c) < 0.01 ? 'unchanged' : `${c > 0 ? '+' : '−'}${Math.abs(c * 100).toFixed(0)}% on before`}</span>
}

export default function CommandCentre() {
  const range = useRange()
  const wide = useMedia('(min-width: 1024px)')
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box)
  const [selected, setSelected] = useState<string | null>(null)
  const { query: topology, seconds, live } = useTopology()
  const service = topology.data?.services.find((s) => s.id === selected)
  const incidents = useProject<Incident[]>('incidents', 'incidents', { status: ['open', 'investigating'] })
  const events = useProject<AppEvent[]>('events', 'events', { limit: '60' }, { ranged: true, every: 30_000 })
  const [left, right] = [272, 340]
  const inset: [number, number] = wide && width ? [left / width, right / width] : [0, 0]

  if (topology.data?.services.length === 0) {
    return (
      <div className="grid flex-1 place-items-center">
        <Empty title="No service has sent data yet">
          Create an API key in{' '}
          <Link to="/settings" className="text-accent hover:underline">
            Settings
          </Link>
          , then add the SDK to your application. The first data appears here within 15 seconds.
        </Empty>
      </div>
    )
  }
  return (
    <div className="flex flex-1 flex-col lg:h-[calc(100dvh-var(--header))] lg:flex-none">
      <div ref={box} className="relative min-h-0 flex-1 max-lg:flex max-lg:flex-col">
        <Result query={topology}>
          {(data) => (
            <>
              <Constellation data={data} seconds={seconds} updatedAt={topology.dataUpdatedAt} live={live} selected={selected} onSelect={setSelected} focus={selected ? [selected] : undefined} inset={inset} className="h-[52dvh] min-h-72 lg:absolute lg:inset-0 lg:h-auto" />
              <div className="over overflow-y-auto border-line max-lg:border-y lg:absolute lg:inset-y-0 lg:left-0 lg:border-r" style={wide ? { width: left } : undefined}>
                <h1 className="px-4 pt-4 pb-3 text-xl leading-6 font-medium tracking-[-0.015em] text-balance">{headline(data.services)}</h1>
                <Register services={data.services} seconds={seconds} selected={selected} onSelect={setSelected} />
                <p className="px-4 py-3 text-xs text-soft">{live ? 'Average of the last 2 minutes' : 'Average of the selected period'}</p>
              </div>
              <div className="over overflow-y-auto border-line max-lg:order-last lg:absolute lg:inset-y-0 lg:right-0 lg:border-l" style={wide ? { width: right } : undefined}>
                {service ? <Inspector service={service} topology={data} onSelect={setSelected} /> : <Feed incidents={incidents} events={events} />}
              </div>
            </>
          )}
        </Result>
        {!wide && <Recorder events={events.data} setFixed={range.setFixed} />}
      </div>
      {wide && <Recorder events={events.data} setFixed={range.setFixed} />}
    </div>
  )
}

type Query<T> = { data: T | undefined; error: unknown; isPending: boolean; refetch: () => unknown }

function Feed({ incidents, events }: { incidents: Query<Incident[]>; events: Query<AppEvent[]> }) {
  const keep = useKeep()
  return (
    <>
      <Region title="Active incidents" aside={<Link to={keep('/incidents')} className="hover:text-ink">All</Link>}>
        <Result query={incidents} lines={2} empty={<p className="px-4 pb-3 text-[13px] text-soft">None. New ones appear here as soon as they are detected.</p>}>
          {(list) => (
            <ul className="pb-1">
              {list.slice(0, 6).map((i) => (
                <li key={i.id}>
                  <Link to={keep(`/incidents/${i.id}`)} className="block border-l-2 border-bad px-3.5 py-2 hover:bg-raised">
                    <span className="block text-[13px] leading-snug font-medium">{i.title}</span>
                    <span className="mt-0.5 flex items-center gap-3 text-xs text-soft">
                      <SeverityTag value={i.severity} />
                      <span className="readout">#{i.number}</span>
                      {ago(i.detected_at)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Result>
      </Region>
      <Region title="Recent deployments">
        <Result query={events} lines={2}>
          {(list) => {
            const deployments = list.filter((e) => e.kind === 'deployment')
            return deployments.length ? (
              <ul className="pb-2">
                {deployments.slice(0, 4).map((e) => (
                  <li key={e.ts + e.service} className="flex items-baseline gap-3 px-4 py-1 text-[13px]">
                    <time className="readout w-16 shrink-0 text-xs text-soft">{time(e.ts)}</time>
                    <span className="min-w-0 flex-1 truncate">{e.service}</span>
                    <span className="readout text-xs">{e.title.replace('Deployed ', '')}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 pb-3 text-[13px] text-soft">None in this range</p>
            )
          }}
        </Result>
      </Region>
      <Region title="Events">
        <Result query={events} lines={4} empty={<p className="px-4 pb-3 text-[13px] text-soft">Nothing happened in this range</p>}>
          {(list) => (
            <ol className="pb-3">
              {list.filter((e) => e.kind !== 'deployment').map((e) => {
                const Icon = EVENT_ICON[e.kind] ?? MessageSquare
                return (
                  <li key={`${e.ts}${e.title}`} className="flex gap-2.5 px-4 py-1.5 text-[13px] leading-snug">
                    <Icon size={14} className={clsx('mt-0.5 shrink-0', e.kind === 'opened' ? 'text-bad' : e.kind === 'recovered' ? 'text-good' : 'text-soft')} aria-hidden />
                    <span className="min-w-0 flex-1">
                      {e.incident_id ? <Link className="hover:underline" to={keep(`/incidents/${e.incident_id}`)}>{e.title}</Link> : e.title}
                    </span>
                    <time className="readout text-xs text-soft">{time(e.ts)}</time>
                  </li>
                )
              })}
            </ol>
          )}
        </Result>
      </Region>
    </>
  )
}

/** Four channels with one cursor, like a chart recorder. Dragging selects a period everywhere. */
function Recorder({ events, setFixed }: { events?: AppEvent[]; setFixed: (from: number, to: number) => void }) {
  const [hover, setHover] = useState<number | null>(null)
  const options = { ranged: true, every: 10_000 }
  const series = useProject<Series>('metrics', 'metrics/series', {}, options)
  const overview = useProject<Overview>('metrics', 'metrics/overview', {}, options)
  const anomalies = useProject<Anomaly[]>('anomalies', 'anomalies', { min_hits: '6' }, options)
  const of = (...metrics: string[]) => anomalies.data?.filter((a) => metrics.includes(a.metric))
  const marks: Mark[] = (events ?? []).filter((e) => e.kind === 'deployment').map((e) => ({ at: Date.parse(e.ts), label: `${e.service} ${e.title}`, color: '#9aabc0' }))
  const { current, previous } = overview.data ?? {}
  const shared = { points: series.data?.points ?? [], hover, onHover: setHover, onSelect: setFixed, marks, height: 70, axis: true }
  const channels: [string, ReactNode, ReactNode][] = [
    ['rps', <Trace key="t" {...shared} label="Throughput, req/s" format={(n) => n.toFixed(n < 10 ? 1 : 0)} floor={1} anomalies={of('request_rate')} signals={[{ key: 'rps', name: 'req/s', color: '#55e5ff' }]} />, <>{compact(current?.requests)} requests <Delta now={current?.requests} before={previous?.requests} /></>],
    ['errors', <Trace key="t" {...shared} label="Error rate" format={percent} floor={0.02} anomalies={of('error_rate')} signals={[{ key: 'error_rate', name: 'errors', color: '#ff5368' }]} />, <>{percent(current?.error_rate)} overall <Delta points now={current?.error_rate} before={previous?.error_rate} /></>],
    ['latency', <Trace key="t" {...shared} label="Latency" format={duration} floor={50} anomalies={of('latency_p95')} signals={[{ key: 'p95_ms', name: 'p95', color: '#4d9eff' }, { key: 'p50_ms', name: 'p50', color: '#9aabc0', dashed: true }, { key: 'p99_ms', name: 'p99', color: '#2f6bb5' }]} />, <>{duration(current?.p95_ms)} p95 overall <Delta now={current?.p95_ms} before={previous?.p95_ms} /></>],
    ['load', <Trace key="t" {...shared} label="CPU and memory" format={(n) => `${n.toFixed(0)}%`} floor={20} anomalies={of('cpu', 'memory')} signals={[{ key: 'cpu_pct', name: 'CPU', color: '#4d9eff' }, { key: 'memory_pct', name: 'memory', color: '#9aabc0', dashed: true }]} />, <>{overview.data?.availability_pct == null ? '–' : `${overview.data.availability_pct.toFixed(1)}%`} available</>],
  ]
  return (
    <section aria-label="Telemetry over time" className="grid shrink-0 border-t border-line bg-side sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-line">
      {channels.map(([key, trace, note]) => (
        <div key={key} className="min-w-0 border-line px-4 pt-3 pb-3 max-lg:border-b">
          {trace}
          <p className="num mt-1.5 truncate text-xs">{note}</p>
        </div>
      ))}
    </section>
  )
}
