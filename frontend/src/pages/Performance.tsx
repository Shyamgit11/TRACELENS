import clsx from 'clsx'
import { useSearchParams } from 'react-router'
import { TimeChart } from '../components/charts'
import { Spectrum } from '../components/Spectrum'
import { Empty, Page, PageHeader, Panel, Result, Select, SimulatedTag, td, th } from '../components/ui'
import { useProject } from '../hooks/useData'
import { useRange } from '../hooks/useRange'
import type { Anomaly, Endpoint, Heatmap, Overview, Series, Service, Totals } from '../types'
import { change, duration, number, percent } from '../utils/format'

export default function Performance() {
  const range = useRange()
  const [search, setSearch] = useSearchParams()
  const service = search.get('service') ?? ''
  const setService = (id: string) =>
    setSearch((old) => {
      const next = new URLSearchParams(old)
      if (id) next.set('service', id)
      else next.delete('service')
      return next
    })
  const params = { service_id: service || null }
  const options = { ranged: true, every: 10_000 }
  const services = useProject<Service[]>('metrics', 'services')
  const overview = useProject<Overview>('metrics', 'metrics/overview', params, options)
  const series = useProject<Series>('metrics', 'metrics/series', params, options)
  const endpoints = useProject<Endpoint[]>('metrics', 'metrics/endpoints', params, options)
  const anomalies = useProject<Anomaly[]>('anomalies', 'anomalies', { ...params, min_hits: '6' }, options)
  const heatmap = useProject<Heatmap>('metrics', 'metrics/heatmap', params, options)
  const points = series.data?.points ?? []

  return (
    <Page>
      <PageHeader
        title="Performance"
        note="Percentiles are computed from merged latency histograms, so they are correct over any range, to within one bucket."
        actions={
          <>
            {overview.data?.has_simulated_data && <SimulatedTag />}
            <Select className="w-auto" aria-label="Service" value={service} onChange={(e) => setService(e.target.value)}>
              <option value="">All services</option>
              {services.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </>
        }
      />
      <div className="space-y-5">
        <Panel title="Latency spectrum">
          <Result query={heatmap} lines={6}>{(data) => <Spectrum data={data} />}</Result>
        </Panel>
        <Panel title="Latency percentiles" aside="Drag to zoom">
          <Result query={series} lines={6}>
            {() => (
              <TimeChart
                height={240}
                label="Latency percentiles"
                points={points}
                format={duration}
                marks={anomalies.data?.filter((a) => a.metric === 'latency_p95')}
                onSelect={range.setFixed}
                lines={[
                  { key: 'p99_ms', name: 'p99', color: '#55e5ff' },
                  { key: 'p95_ms', name: 'p95', color: '#4d9eff' },
                  { key: 'p50_ms', name: 'Median', color: '#9aabc0', dashed: true },
                ]}
              />
            )}
          </Result>
        </Panel>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <Panel title="Endpoints, slowest first" flush>
            <Result query={endpoints} empty={<Empty title="No requests in this range" />}>
              {(list) => (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[44rem] text-[13px]">
                    <thead className="border-b border-line">
                      <tr>
                        <th className={th}>Endpoint</th>
                        <th className={th}>Service</th>
                        {['Requests', 'Errors', 'Median', 'p95', 'p99', 'p95 change'].map((h) => <th key={h} className={clsx(th, 'text-right')}>{h}</th>)}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {list.map((e) => {
                        const c = change(e.p95_ms, e.previous_p95_ms)
                        return (
                          <tr key={e.service + e.endpoint} className="num">
                            <td className={clsx(td, 'font-mono text-xs leading-5')}>{e.endpoint}</td>
                            <td className={td}>{e.service}</td>
                            <td className={clsx(td, 'text-right')}>{number(e.requests)}</td>
                            <td className={clsx(td, 'text-right', (e.error_rate ?? 0) >= 0.05 && 'text-bad')}>{percent(e.error_rate)}</td>
                            <td className={clsx(td, 'text-right')}>{duration(e.p50_ms)}</td>
                            <td className={clsx(td, 'text-right')}>{duration(e.p95_ms)}</td>
                            <td className={clsx(td, 'text-right')}>{duration(e.p99_ms)}</td>
                            <td className={clsx(td, 'text-right', c == null || Math.abs(c) < 0.2 ? 'text-soft' : c > 0 ? 'text-bad' : 'text-good')}>
                              {c == null ? '–' : `${c > 0 ? '+' : '−'}${Math.abs(c * 100).toFixed(0)}%`}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Result>
          </Panel>
          <Panel title="Compared with the period before" flush>
            <Result query={overview} lines={5}>{({ current, previous }) => <Comparison current={current} previous={previous} />}</Result>
          </Panel>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
          <Panel title="Requests per second">
            <TimeChart area label="Requests per second" points={points} format={(n) => n.toFixed(n < 10 ? 1 : 0)} onSelect={range.setFixed} lines={[{ key: 'rps', name: 'Requests per second', color: '#4d9eff' }]} />
          </Panel>
          <Panel title="Error rate">
            <TimeChart area label="Error rate" points={points} format={percent} onSelect={range.setFixed} lines={[{ key: 'error_rate', name: 'Error rate', color: '#ff5368' }]} />
          </Panel>
        </div>
      </div>
    </Page>
  )
}

function Comparison({ current, previous }: { current: Totals; previous: Totals }) {
  const rows: [string, (t: Totals) => string][] = [
    ['Requests', (t) => number(t.requests)],
    ['Error rate', (t) => percent(t.error_rate)],
    ['Average', (t) => duration(t.avg_ms)],
    ['p95', (t) => duration(t.p95_ms)],
  ]
  return (
    <table className="w-full text-[13px]">
      <thead className="border-b border-line">
        <tr>
          <th className={th}><span className="sr-only">Measure</span></th>
          <th className={clsx(th, 'text-right')}>Before</th>
          <th className={clsx(th, 'text-right')}>Selected</th>
        </tr>
      </thead>
      <tbody className="num divide-y divide-line">
        {rows.map(([name, value]) => (
          <tr key={name}>
            <td className={td}>{name}</td>
            <td className={clsx(td, 'text-right text-soft')}>{value(previous)}</td>
            <td className={clsx(td, 'text-right')}>{value(current)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
