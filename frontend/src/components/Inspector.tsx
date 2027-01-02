import clsx from 'clsx'
import { X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { useProject } from '../hooks/useData'
import { useKeep, useRange } from '../hooks/useRange'
import type { Anomaly, Incident, Series, Service, Topology } from '../types'
import { ago, duration, percent } from '../utils/format'
import { Trace } from './Trace'
import { HealthTag, Region, Result, SeverityTag, SimulatedTag } from './ui'

const DOT = { healthy: 'bg-good', degraded: 'bg-warn', down: 'bg-bad', unknown: 'bg-edge' }

/** Every service with its readings. It is also how the 3D scene is used with a keyboard. */
export function Register({ services, seconds, selected, onSelect }: { services: Service[]; seconds: number; selected: string | null; onSelect: (id: string | null) => void }) {
  const rank = { down: 0, degraded: 1, unknown: 2, healthy: 3 }
  const sorted = [...services].sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name))
  return (
    <table className="w-full text-[13px]">
      <thead>
        <tr className="text-left [&>th]:pb-1 [&>th]:font-normal">
          <th className="tag pl-4">Service</th>
          <th className="tag text-right">p95</th>
          <th className="tag text-right">Req/s</th>
          <th className="tag pr-4 text-right">Err</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((s) => (
          <tr key={s.id} className={clsx('relative transition-colors hover:bg-raised', selected === s.id && 'bg-raised')}>
            <td className="max-w-0 min-w-28 py-1.5 pl-4">
              <button type="button" aria-pressed={selected === s.id} onClick={() => onSelect(selected === s.id ? null : s.id)} className="flex w-full items-center gap-2 text-left after:absolute after:inset-0">
                <span className={clsx('size-2 shrink-0', s.status === 'healthy' ? 'rounded-full' : 'rotate-45', DOT[s.status])} aria-hidden />
                <span className="truncate font-medium">{s.name}</span>
                <span className="sr-only">{s.status}</span>
              </button>
            </td>
            <td className="readout py-1.5 text-right text-xs">{duration(s.p95_ms)}</td>
            <td className="readout py-1.5 text-right text-xs">{s.requests ? (s.requests / seconds).toFixed(1) : '–'}</td>
            <td className={clsx('readout py-1.5 pr-4 text-right text-xs', (s.error_rate ?? 0) >= 0.02 && 'text-bad')}>{percent(s.error_rate)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const Reading = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt className="tag">{name}</dt>
    <dd className="readout text-sm">{children}</dd>
  </div>
)

export function Inspector({ service, topology, onSelect }: { service: Service; topology: Topology; onSelect: (id: string | null) => void }) {
  const keep = useKeep()
  const range = useRange()
  const [hover, setHover] = useState<number | null>(null)
  const options = { ranged: true, every: 10_000 }
  const series = useProject<Series>('metrics', 'metrics/series', { service_id: service.id }, options)
  const anomalies = useProject<Anomaly[]>('anomalies', 'anomalies', { service_id: service.id, min_hits: '6' }, options)
  const incidents = useProject<Incident[]>('incidents', 'incidents', { service_id: service.id, status: ['open', 'investigating'] })
  const points = series.data?.points ?? []
  const of = (...metrics: string[]) => anomalies.data?.filter((a) => metrics.includes(a.metric))
  const neighbours = (from: 'caller' | 'callee', to: 'caller' | 'callee') =>
    topology.links.filter((l) => l[from] === service.name).flatMap((l) => topology.services.find((s) => s.name === l[to]) ?? [])
  const shared = { points, hover, onHover: setHover, onSelect: range.setFixed, height: 52 }

  return (
    <div>
      <header className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg leading-6 font-medium">{service.name}</h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-soft">
            <HealthTag value={service.status} />
            {service.environment}
            {service.is_simulated && <SimulatedTag />}
          </p>
        </div>
        <button type="button" aria-label="Close service details" className="grid size-8 shrink-0 place-items-center text-soft hover:text-ink" onClick={() => onSelect(null)}>
          <X size={16} />
        </button>
      </header>
      {Boolean(incidents.data?.length) && (
        <ul className="border-b border-line">
          {incidents.data?.map((i) => (
            <li key={i.id}>
              <Link to={keep(`/incidents/${i.id}`)} className="flex items-center gap-3 bg-bad/10 px-4 py-2 text-[13px] hover:bg-bad/20">
                <span className="min-w-0 flex-1 truncate">#{i.number} {i.title}</span>
                <SeverityTag value={i.severity} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-4 border-b border-line p-4">
        <Result query={series} lines={6}>
          {() => (
            <>
              <Trace {...shared} label="Latency" format={duration} floor={50} anomalies={of('latency_p95')} signals={[{ key: 'p95_ms', name: 'p95', color: '#4d9eff' }, { key: 'p50_ms', name: 'median', color: '#9aabc0', dashed: true }]} />
              <Trace {...shared} label="Error rate" format={percent} floor={0.02} anomalies={of('error_rate')} signals={[{ key: 'error_rate', name: 'errors', color: '#ff5368' }]} />
              <Trace {...shared} label="Requests per second" format={(n) => n.toFixed(1)} floor={1} anomalies={of('request_rate')} signals={[{ key: 'rps', name: 'rps', color: '#55e5ff' }]} axis />
            </>
          )}
        </Result>
      </div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-2.5 border-b border-line p-4">
        <Reading name="CPU">{service.cpu_pct == null ? '–' : `${service.cpu_pct.toFixed(0)}%`}</Reading>
        <Reading name="Memory">{service.memory_pct == null ? '–' : `${service.memory_pct.toFixed(0)}%`}</Reading>
        <Reading name="Available">{service.availability_pct == null ? '–' : `${service.availability_pct.toFixed(service.availability_pct === 100 ? 0 : 1)}%`}</Reading>
        <Reading name="Version">{service.last_deployment ?? '–'}</Reading>
        <Reading name="Heartbeat">{ago(service.last_heartbeat_at)}</Reading>
      </dl>
      {[
        ['Depends on', neighbours('caller', 'callee')] as const,
        ['Used by', neighbours('callee', 'caller')] as const,
      ].map(([title, list]) => (
        <Region key={title} title={title}>
          <p className="flex flex-wrap gap-x-4 gap-y-1 px-4 pb-3 text-[13px]">
            {list.length === 0 && <span className="text-soft">No service reported</span>}
            {list.map((s) => (
              <button key={s.id} type="button" className="inline-flex items-center gap-1.5 hover:underline" onClick={() => onSelect(s.id)}>
                <span className={clsx('size-2', s.status === 'healthy' ? 'rounded-full' : 'rotate-45', DOT[s.status])} aria-hidden />
                {s.name}
              </button>
            ))}
          </p>
        </Region>
      ))}
      <p className="flex flex-wrap gap-x-4 gap-y-1 p-4 text-[13px]">
        <Link className="text-accent hover:underline" to={keep('/telemetry', { service: service.id })}>Logs</Link>
        <Link className="text-accent hover:underline" to={keep('/performance', { service: service.id })}>Endpoints</Link>
        <Link className="text-accent hover:underline" to={`/incidents?service=${service.id}`}>All incidents</Link>
      </p>
    </div>
  )
}
