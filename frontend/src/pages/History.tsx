import { useDeferredValue, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Empty, Page, PageHeader, Panel, Result, SearchInput, td, th } from '../components/ui'
import { useProject } from '../hooks/useData'
import { useWidth } from '../hooks/useMedia'
import type { DetectorQuality, Incident, LogGroup, Memory } from '../types'
import { ago, dateTime, metricName, number, percent } from '../utils/format'

const DAY = 86_400_000
const METHOD: Record<string, string> = { robust_z: 'Robust z-score', isolation_forest: 'Isolation Forest', ewma: 'Moving average (EWMA)', fixed_threshold: 'Fixed limit' }

export default function History() {
  const [text, setText] = useState('')
  const q = useDeferredValue(text.trim())
  const [since] = useState(() => new Date(Date.now() - 7 * DAY).toISOString())
  const memories = useProject<Memory[]>('incidents', 'memories', { q })
  const incidents = useProject<Incident[]>('incidents', 'incidents', { limit: '500' })
  const groups = useProject<LogGroup[]>('logs-history', 'log-groups', { from: since, level: ['ERROR', 'CRITICAL'], limit: '8' })
  const quality = useProject<DetectorQuality[]>('quality', 'anomalies/quality')
  return (
    <Page>
      <PageHeader title="Historical intelligence" note="What went wrong before, what really caused it, and how well detection worked." />
      <div className="space-y-5">
        <Panel title="Incidents in the last 30 days">
          <Result query={incidents} lines={2}>{(list) => <Calendar incidents={list} />}</Result>
        </Panel>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Panel flush title="Confirmed causes">
            <div className="border-b border-line p-3">
              <SearchInput placeholder="Describe a problem to find similar ones" aria-label="Describe a problem" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            <Result query={memories} empty={<Empty title="No cause has been recorded">Resolve an incident and record what caused it. Later investigations can then use it.</Empty>}>
              {(list) => (
                <ul className="divide-y divide-line">
                  {list.map((m) => (
                    <li key={m.id} className="px-4 py-3 text-[13px]">
                      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                        {m.incident_id ? <Link className="text-sm font-medium hover:underline" to={`/incidents/${m.incident_id}`}>{m.title}</Link> : <span className="text-sm font-medium">{m.title}</span>}
                        <span className="num text-xs text-soft">{m.similarity != null && `${percent(m.similarity)} alike, `}{dateTime(m.occurred_at)}{m.is_sample && ', sample record'}</span>
                      </p>
                      <p className="mt-1"><span className="text-soft">Cause: </span>{m.cause}</p>
                      <p><span className="text-soft">Fix: </span>{m.resolution}</p>
                      <p className="mt-1 text-xs text-soft">{m.affected_services.join(', ')}{m.metrics.length > 0 && `: ${m.metrics.map((x) => metricName[x] ?? x).join(', ')}`}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Result>
          </Panel>
          <div className="space-y-5">
            <Panel flush title="Was detection right?">
              <Result query={quality} empty={<Empty title="Nothing detected yet" />}>
                {(list) => (
                  <table className="w-full text-[13px]">
                    <thead className="border-b border-line"><tr><th className={th}>Method</th><th className={`${th} text-right`}>Detected</th><th className={`${th} text-right`}>Reviewed</th><th className={`${th} text-right`}>False</th></tr></thead>
                    <tbody className="divide-y divide-line">
                      {list.map((m) => (
                        <tr key={m.method}>
                          <td className={td}>{METHOD[m.method] ?? m.method}</td>
                          <td className={`${td} readout text-right`}>{number(m.confirmed)}</td>
                          <td className={`${td} readout text-right`}>{number(m.reviewed)}</td>
                          <td className={`${td} readout text-right`}>{number(m.false_alarms)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Result>
              <p className="border-t border-line px-4 py-2.5 text-xs text-soft">Counts come from the verdicts people give on an incident page. Only reviewed detections say anything about accuracy.</p>
            </Panel>
            <Panel flush title="Most frequent errors, last 7 days">
              <Result query={groups} empty={<Empty title="No errors in the last 7 days" />}>
                {(list) => (
                  <ul className="divide-y divide-line">
                    {list.map((g) => (
                      <li key={g.id}>
                        <Link to={`/telemetry?group=${g.id}&range=7d`} className="flex gap-3 px-4 py-2 text-[13px] hover:bg-raised">
                          <span className="readout w-12 shrink-0 text-right">{number(g.count_in_range)}</span>
                          <span className="min-w-0"><span className="block truncate font-mono text-xs leading-5">{g.template}</span><span className="text-xs text-soft">{g.service}, last seen {ago(g.last_seen)}</span></span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Result>
            </Panel>
          </div>
        </div>
      </div>
    </Page>
  )
}

/** One mark per incident: across is the day, up is the severity. */
function Calendar({ incidents }: { incidents: Incident[] }) {
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box)
  const [now] = useState(Date.now)
  const start = now - 30 * DAY
  const levels = ['critical', 'high', 'medium', 'low']
  const color = { critical: '#ff5368', high: '#ff5368', medium: '#f2b85b', low: '#9aabc0' }
  const recent = incidents.filter((i) => Date.parse(i.detected_at) >= start)
  const x = (t: number) => 64 + ((t - start) / (30 * DAY)) * Math.max(1, width - 76)
  return (
    <div ref={box}>
      <svg width="100%" height={124} role="img" aria-label={`${recent.length} incidents in the last 30 days`}>
        {levels.map((l, i) => (
          <g key={l}>
            <text x="0" y={18 + i * 26} dominantBaseline="middle" fill="#9aabc0" fontSize="12">{l[0].toUpperCase() + l.slice(1)}</text>
            <line x1="64" x2={width} y1={18 + i * 26} y2={18 + i * 26} stroke="#1e2a3a" />
          </g>
        ))}
        {[30, 20, 10, 0].map((d) => (
          <text key={d} x={x(now - d * DAY)} y="118" textAnchor={d === 0 ? 'end' : 'start'} fill="#9aabc0" fontSize="11">{d ? new Date(now - d * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'Now'}</text>
        ))}
        {recent.map((i) => (
          <Link key={i.id} to={`/incidents/${i.id}`} aria-label={`#${i.number} ${i.title}`}>
            <circle cx={x(Date.parse(i.detected_at))} cy={18 + levels.indexOf(i.severity) * 26} r="5" fill={i.resolved_at ? '#07090d' : color[i.severity]} stroke={color[i.severity]} strokeWidth="1.5">
              <title>{`#${i.number} ${i.title}, ${dateTime(i.detected_at)}, ${i.status}`}</title>
            </circle>
          </Link>
        ))}
      </svg>
      <p className="text-xs text-soft">Filled marks are unresolved. Choose one to open it.</p>
    </div>
  )
}
