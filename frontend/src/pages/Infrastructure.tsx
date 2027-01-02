import clsx from 'clsx'
import { Rows3, Share2 } from 'lucide-react'
import { useRef } from 'react'
import { useSearchParams } from 'react-router'
import { Inspector, Register } from '../components/Inspector'
import { Button, Empty, HealthTag, Result, Select, td, th } from '../components/ui'
import { useProject } from '../hooks/useData'
import { useMedia, useWidth } from '../hooks/useMedia'
import { useTopology } from '../hooks/useTopology'
import { Constellation } from '../scene/Constellation'
import type { Detected } from '../scene/model'
import type { Incident, IncidentDetail, Topology } from '../types'
import { ago, duration, number, percent } from '../utils/format'

/** Affected services by the time of their first anomaly. It is an order, not a cause. */
export function detectionOrder(incident?: Pick<IncidentDetail, 'anomalies' | 'service' | 'detected_at'>): Detected[] {
  if (!incident) return []
  const first = new Map<string, number>()
  for (const a of incident.anomalies) first.set(a.service, Math.min(first.get(a.service) ?? Infinity, Date.parse(a.detected_at)))
  if (!first.has(incident.service)) first.set(incident.service, Date.parse(incident.detected_at))
  const times = [...new Set(first.values())].sort((a, b) => a - b)
  return [...first].map(([name, at]) => ({ name, rank: times.indexOf(at) })).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
}

export function DetectionOrder({ order }: { order: Detected[] }) {
  return (
    <ol className="text-[13px]">
      {order.map((o) => (
        <li key={o.name} className="flex gap-2"><span className="readout w-4 text-soft">{o.rank + 1}</span>{o.name}</li>
      ))}
    </ol>
  )
}

export default function Infrastructure() {
  const [search, setSearch] = useSearchParams()
  const selected = search.get('service')
  const incidentId = search.get('incident')
  const table = search.get('view') === 'table'
  const wide = useMedia('(min-width: 1024px)')
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box)
  const { query: topology, seconds, live } = useTopology()
  const incidents = useProject<Incident[]>('incidents', 'incidents')
  const incident = useProject<IncidentDetail>('incidents', incidentId ? `incidents/${incidentId}` : null)
  const order = incidentId ? detectionOrder(incident.data) : []
  const set = (key: string, value: string | null) =>
    setSearch((old) => {
      const next = new URLSearchParams(old)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true })
  const select = (id: string | null) => set('service', id)
  const [left, right] = [272, 380]

  return (
    <div ref={box} className="relative flex flex-1 flex-col lg:h-[calc(100dvh-var(--header))] lg:flex-none">
      <Result query={topology} isEmpty={(t) => t.services.length === 0} empty={<div className="grid flex-1 place-items-center"><Empty title="No services yet">A service appears after its first heartbeat.</Empty></div>}>
        {(data) => {
          const service = data.services.find((s) => s.id === selected)
          return (
            <>
              <div className="over z-10 border-line max-lg:border-b lg:absolute lg:inset-y-0 lg:left-0 lg:overflow-y-auto lg:border-r" style={wide ? { width: left } : undefined}>
                <h1 className="px-4 pt-4 text-xl leading-6 font-medium tracking-[-0.015em]">Service constellation</h1>
                <div className="flex flex-wrap gap-2 p-4">
                  <div role="group" aria-label="View" className="flex border border-line">
                    {([['Map', Share2, false], ['Table', Rows3, true]] as const).map(([name, Icon, on]) => (
                      <Button key={name} tone="quiet" aria-pressed={table === on} className="h-7 px-2.5 aria-pressed:bg-raised aria-pressed:text-ink" onClick={() => set('view', on ? 'table' : null)}>
                        <Icon size={13} /> {name}
                      </Button>
                    ))}
                  </div>
                  <Select className="w-full" aria-label="Show an incident" value={incidentId ?? ''} onChange={(e) => set('incident', e.target.value || null)}>
                    <option value="">No incident overlay</option>
                    {incidents.data?.map((i) => (
                      <option key={i.id} value={i.id}>#{i.number} {i.title}</option>
                    ))}
                  </Select>
                </div>
                <Register services={data.services} seconds={seconds} selected={selected} onSelect={select} />
                {order.length > 0 && (
                  <div className="p-4 text-[13px]">
                    <h2 className="font-medium">Order of detection</h2>
                    <DetectionOrder order={order} />
                    <p className="mt-2 text-xs text-soft">Equal numbers were detected at the same moment. The order does not prove what caused what.</p>
                  </div>
                )}
              </div>
              {table ? (
                <div className="min-h-0 flex-1 overflow-auto" style={wide ? { marginLeft: left, marginRight: service ? right : 0 } : undefined}>
                  <ServiceTable data={data} selected={selected} onSelect={select} />
                </div>
              ) : (
                <Constellation data={data} seconds={seconds} updatedAt={topology.dataUpdatedAt} live={live} selected={selected} onSelect={select} order={order} focus={selected ? [selected] : order.length ? order.map((o) => o.name) : undefined} inset={wide && width ? [left / width, service ? right / width : 0] : undefined} className="h-[60dvh] lg:absolute lg:inset-0 lg:h-auto" />
              )}
              {service && (
                <div className="over z-10 border-line max-lg:border-t lg:absolute lg:inset-y-0 lg:right-0 lg:overflow-y-auto lg:border-l" style={wide ? { width: right } : undefined}>
                  <Inspector key={service.id} service={service} topology={data} onSelect={select} />
                </div>
              )}
            </>
          )
        }}
      </Result>
    </div>
  )
}

function ServiceTable({ data, selected, onSelect }: { data: Topology; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <table className="w-full min-w-[56rem] text-[13px]">
      <thead className="sticky top-0 z-10 bg-side">
        <tr>
          <th className={th}>Service</th>
          <th className={th}>Status</th>
          {['Availability', 'Requests', 'Error rate', 'p95', 'CPU', 'Memory'].map((h) => <th key={h} className={clsx(th, 'text-right')}>{h}</th>)}
          <th className={th}>Version</th>
          <th className={th}>Last heartbeat</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {data.services.map((s) => (
          <tr key={s.id} className={clsx('hover:bg-raised', s.id === selected && 'bg-raised')}>
            <td className={td}>
              <button type="button" className="font-medium hover:underline" aria-pressed={s.id === selected} onClick={() => onSelect(s.id)}>{s.name}</button>
              <span className="ml-2 text-xs text-soft">{s.environment}</span>
            </td>
            <td className={td}><HealthTag value={s.status} /></td>
            <td className={clsx(td, 'readout text-right')}>{s.availability_pct == null ? '–' : `${s.availability_pct.toFixed(1)}%`}</td>
            <td className={clsx(td, 'readout text-right')}>{number(s.requests)}</td>
            <td className={clsx(td, 'readout text-right')}>{percent(s.error_rate)}</td>
            <td className={clsx(td, 'readout text-right')}>{duration(s.p95_ms)}</td>
            <td className={clsx(td, 'readout text-right')}>{s.cpu_pct == null ? '–' : `${s.cpu_pct.toFixed(0)}%`}</td>
            <td className={clsx(td, 'readout text-right')}>{s.memory_pct == null ? '–' : `${s.memory_pct.toFixed(0)}%`}</td>
            <td className={clsx(td, 'readout')}>{s.last_deployment ?? '–'}</td>
            <td className={clsx(td, 'num text-soft')}>{ago(s.last_heartbeat_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
