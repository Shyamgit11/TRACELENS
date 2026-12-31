import clsx from 'clsx'
import { useState } from 'react'
import { Link } from 'react-router'
import { TimeChart } from '../components/charts'
import { TopologyMap } from '../components/TopologyMap'
import { Empty, HealthTag, PageHeader, Panel, Result, SimulatedTag, td, th } from '../components/ui'
import { useProject } from '../hooks/useData'
import { useKeep, useRange } from '../hooks/useRange'
import type { Series, Topology } from '../types'
import { ago, duration, number, percent } from '../utils/format'

export default function Services() {
  const range = useRange()
  const keep = useKeep()
  const every = 10_000
  const topology = useProject<Topology>('metrics', 'services/topology', {}, { ranged: true, every })
  const [chosen, setChosen] = useState<string | null>(null)
  const service = topology.data?.services.find((s) => s.id === chosen) ?? topology.data?.services[0]
  const series = useProject<Series>('metrics', service ? 'metrics/series' : null, { service_id: service?.id }, { ranged: true, every })
  const points = series.data?.points ?? []

  return (
    <>
      <PageHeader title="Service health" actions={topology.data?.services.some((s) => s.is_simulated) && <SimulatedTag />} />
      <Result query={topology} isEmpty={(t) => t.services.length === 0} empty={<Panel><Empty title="No services yet">A service appears after its first heartbeat.</Empty></Panel>}>
        {(data) => (
          <div className="space-y-4">
            <Panel title="Dependencies" aside="Requests flow from left to right">
              <TopologyMap data={data} selected={service?.id} onSelect={setChosen} />
            </Panel>
            <Panel flush>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[60rem] text-[13px]">
                  <thead className="border-b border-line">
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
                      <tr key={s.id} className={clsx('hover:bg-raised', s.id === service?.id && 'bg-raised/60')}>
                        <td className={td}>
                          <button type="button" className="font-medium hover:underline" aria-pressed={s.id === service?.id} onClick={() => setChosen(s.id)}>{s.name}</button>
                          <span className="ml-2 text-xs text-soft">{s.environment}</span>
                        </td>
                        <td className={td}><HealthTag value={s.status} /></td>
                        <td className={clsx(td, 'num text-right')}>{s.availability_pct == null ? '–' : `${s.availability_pct.toFixed(1)}%`}</td>
                        <td className={clsx(td, 'num text-right')}>{number(s.requests)}</td>
                        <td className={clsx(td, 'num text-right')}>{percent(s.error_rate)}</td>
                        <td className={clsx(td, 'num text-right')}>{duration(s.p95_ms)}</td>
                        <td className={clsx(td, 'num text-right')}>{s.cpu_pct == null ? '–' : `${s.cpu_pct.toFixed(0)}%`}</td>
                        <td className={clsx(td, 'num text-right')}>{s.memory_pct == null ? '–' : `${s.memory_pct.toFixed(0)}%`}</td>
                        <td className={clsx(td, 'font-mono text-xs')}>{s.last_deployment ?? '–'}</td>
                        <td className={clsx(td, 'num text-soft')}>{ago(s.last_heartbeat_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            {service && (
              <div className="grid gap-4 lg:grid-cols-3">
                <Panel title={`${service.name}: response time`} aside={<Link className="hover:text-ink" to={keep('/logs', { service: service.id })}>Logs</Link>}>
                  <TimeChart label="Response time" points={points} format={duration} onSelect={range.setFixed} lines={[{ key: 'p95_ms', name: 'p95', color: '#537bff' }, { key: 'p50_ms', name: 'Median', color: '#9aa4b5', dashed: true }]} />
                </Panel>
                <Panel title={`${service.name}: error rate`}>
                  <TimeChart area label="Error rate" points={points} format={percent} onSelect={range.setFixed} lines={[{ key: 'error_rate', name: 'Error rate', color: '#f87171' }]} />
                </Panel>
                <Panel title={`${service.name}: CPU and memory`}>
                  <TimeChart label="CPU and memory" points={points} format={(n) => `${n.toFixed(0)}%`} onSelect={range.setFixed} lines={[{ key: 'memory_pct', name: 'Memory', color: '#e76624' }, { key: 'cpu_pct', name: 'CPU', color: '#537bff' }]} />
                </Panel>
              </div>
            )}
          </div>
        )}
      </Result>
    </>
  )
}
