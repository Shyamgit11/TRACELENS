import clsx from 'clsx'
import { AlertTriangle, CheckCircle2, MessageSquare, Rocket, Search, TrendingUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { TimeChart } from '../components/charts'
import { Empty, HealthTag, PageHeader, Panel, Result, SeverityTag, SimulatedTag, StatusTag } from '../components/ui'
import { useProject } from '../hooks/useData'
import { useKeep, useRange } from '../hooks/useRange'
import type { Anomaly, AppEvent, Incident, Overview, Series, Service } from '../types'
import { ago, change, compact, duration, percent, time } from '../utils/format'

const CONFIRMED = { min_hits: '6' }

/** Change against the period of equal length just before. Rises are only good or bad for some
 *  numbers, so request volume stays neutral. */
function Delta({ now, before, points }: { now?: number | null; before?: number | null; points?: boolean }) {
  if (points) {
    if (now == null || before == null) return <span className="text-soft">No earlier data</span>
    const d = (now - before) * 100
    if (Math.abs(d) < 0.05) return <span className="text-soft">Same as before</span>
    return <span className={d > 0 ? 'text-bad' : 'text-good'}>{`${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} points`}</span>
  }
  const c = change(now, before)
  if (c == null) return <span className="text-soft">No earlier data</span>
  if (Math.abs(c) < 0.01) return <span className="text-soft">Same as before</span>
  return <span className="text-soft">{`${c > 0 ? '+' : '−'}${Math.abs(c * 100).toFixed(0)}% on before`}</span>
}

const Stat = ({ label, value, note }: { label: string; value: ReactNode; note: ReactNode }) => (
  <div className="min-w-0 px-4 py-3">
    <dt className="text-xs text-soft">{label}</dt>
    <dd className="num mt-0.5 font-display text-xl leading-7 font-medium">{value}</dd>
    <dd className="num truncate text-xs">{note}</dd>
  </div>
)

const EVENT_ICON: Record<string, typeof Search> = {
  opened: AlertTriangle,
  anomaly: TrendingUp,
  severity: TrendingUp,
  recovered: CheckCircle2,
  status: CheckCircle2,
  investigation: Search,
  deployment: Rocket,
}

export default function Dashboard() {
  const range = useRange()
  const keep = useKeep()
  const every = 10_000
  const overview = useProject<Overview>('metrics', 'metrics/overview', {}, { ranged: true, every })
  const series = useProject<Series>('metrics', 'metrics/series', {}, { ranged: true, every })
  const services = useProject<Service[]>('metrics', 'services', {}, { ranged: true, every })
  const anomalies = useProject<Anomaly[]>('anomalies', 'anomalies', CONFIRMED, { ranged: true, every })
  const incidents = useProject<Incident[]>('incidents', 'incidents', { status: ['open', 'investigating'] })
  const events = useProject<AppEvent[]>('events', 'events', { limit: '20' }, { ranged: true, every: 30_000 })
  const points = series.data?.points ?? []
  const marks = (metric: string) => anomalies.data?.filter((a) => a.metric === metric) ?? []

  if (services.data?.length === 0) {
    return (
      <Panel>
        <Empty title="No service has sent data yet">
          Create an API key in{' '}
          <Link to="/settings" className="text-[#8aa5ff] hover:underline">
            Settings
          </Link>
          , then add the SDK to your application. The first data appears here within 15 seconds.
        </Empty>
      </Panel>
    )
  }

  return (
    <>
      <PageHeader title="Dashboard" actions={overview.data?.has_simulated_data && <SimulatedTag />} />
      <div className="space-y-4">
        <Panel flush>
          <Result query={overview} lines={2}>
            {({ current, previous, ...o }) => (
              <dl className="grid grid-cols-2 divide-line sm:grid-cols-4 xl:grid-cols-7 xl:divide-x">
                <Stat
                  label="Health"
                  value={<HealthTag value={o.health} />}
                  note={<span className="text-soft">{services.data?.filter((s) => s.status === 'healthy').length ?? 0} of {services.data?.length ?? 0} services healthy</span>}
                />
                <Stat label="Requests" value={compact(current.requests)} note={<Delta now={current.requests} before={previous.requests} />} />
                <Stat label="Error rate" value={percent(current.error_rate)} note={<Delta points now={current.error_rate} before={previous.error_rate} />} />
                <Stat label="Average response" value={duration(current.avg_ms)} note={<span className="text-soft">{duration(current.p95_ms)} at p95</span>} />
                <Stat
                  label="Availability"
                  value={o.availability_pct == null ? '–' : `${o.availability_pct.toFixed(o.availability_pct === 100 ? 0 : 1)}%`}
                  note={<span className="text-soft">From heartbeats</span>}
                />
                <Stat label="Active incidents" value={<span className={clsx(o.active_incidents > 0 && 'text-bad')}>{o.active_incidents}</span>} note={<span className="text-soft">Now</span>} />
                <Stat label="Anomalies" value={o.anomalies} note={<span className="text-soft">In this range</span>} />
              </dl>
            )}
          </Result>
        </Panel>

        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Response time" aside="Drag to zoom">
            <Result query={series} lines={5}>
              {() => (
                <TimeChart
                  label="Response time"
                  points={points}
                  format={duration}
                  marks={marks('latency_p95')}
                  onSelect={range.setFixed}
                  lines={[
                    { key: 'p95_ms', name: 'p95', color: '#537bff' },
                    { key: 'p50_ms', name: 'Median', color: '#9aa4b5', dashed: true },
                  ]}
                />
              )}
            </Result>
          </Panel>
          <Panel title="Error rate">
            <Result query={series} lines={5}>
              {() => (
                <TimeChart area label="Error rate" points={points} format={percent} marks={marks('error_rate')} onSelect={range.setFixed} lines={[{ key: 'error_rate', name: 'Error rate', color: '#f87171' }]} />
              )}
            </Result>
          </Panel>
          <Panel title="Requests per second">
            <Result query={series} lines={5}>
              {() => (
                <TimeChart area label="Requests per second" points={points} format={(n) => n.toFixed(n < 10 ? 1 : 0)} marks={marks('request_rate')} onSelect={range.setFixed} lines={[{ key: 'rps', name: 'Requests per second', color: '#537bff' }]} />
              )}
            </Result>
          </Panel>
          <Panel title="Average CPU and memory">
            <Result query={series} lines={5}>
              {() => (
                <TimeChart
                  label="CPU and memory"
                  points={points}
                  format={(n) => `${n.toFixed(0)}%`}
                  marks={[...marks('cpu'), ...marks('memory')]}
                  onSelect={range.setFixed}
                  lines={[
                    { key: 'memory_pct', name: 'Memory', color: '#e76624' },
                    { key: 'cpu_pct', name: 'CPU', color: '#537bff' },
                  ]}
                />
              )}
            </Result>
          </Panel>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Panel title="Active incidents" flush aside={<Link to={keep('/incidents')} className="hover:text-ink">All incidents</Link>}>
            <Result query={incidents} empty={<Empty title="No active incidents">New ones appear here as soon as they are detected.</Empty>}>
              {(list) => (
                <ul className="divide-y divide-line">
                  {list.map((i) => (
                    <li key={i.id}>
                      <Link to={keep(`/incidents/${i.id}`)} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 hover:bg-raised">
                        <span className="num w-8 font-mono text-xs text-soft">#{i.number}</span>
                        <span className="min-w-40 flex-1 font-medium">{i.title}</span>
                        <SeverityTag value={i.severity} />
                        <StatusTag value={i.status} />
                        <span className="num w-16 text-right text-xs text-soft">{ago(i.detected_at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Result>
          </Panel>
          <Panel title="Recent events" flush>
            <Result query={events} empty={<Empty title="Nothing happened in this range">Deployments, incidents and notes appear here.</Empty>}>
              {(list) => (
                <ol className="max-h-80 divide-y divide-line overflow-y-auto" tabIndex={0} aria-label="Recent events">
                  {list.map((e) => {
                    const Icon = EVENT_ICON[e.kind] ?? MessageSquare
                    return (
                      <li key={`${e.ts}${e.title}${e.service}`} className="flex gap-2.5 px-4 py-2 text-[13px]">
                        <Icon size={14} className={clsx('mt-0.5 shrink-0', e.kind === 'opened' ? 'text-bad' : e.kind === 'recovered' ? 'text-good' : 'text-soft')} aria-hidden />
                        <span className="min-w-0 flex-1">
                          {e.incident_id ? (
                            <Link className="hover:underline" to={keep(`/incidents/${e.incident_id}`)}>
                              {e.title}
                            </Link>
                          ) : (
                            <>
                              {e.service}: {e.title}
                            </>
                          )}
                        </span>
                        <time className="num shrink-0 font-mono text-xs leading-5 text-soft">{time(e.ts)}</time>
                      </li>
                    )
                  })}
                </ol>
              )}
            </Result>
          </Panel>
        </div>
      </div>
    </>
  )
}
