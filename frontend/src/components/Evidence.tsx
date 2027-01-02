import clsx from 'clsx'
import { X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { useProject } from '../hooks/useData'
import { useWidth } from '../hooks/useMedia'
import type { Anomaly, Evidence, EvidenceItem, Investigation, LogPage, Series, Service } from '../types'
import { dateTime, duration, metricName, metricValue, percent, time } from '../utils/format'
import { type Signal, Trace } from './Trace'
import { LevelTag, Result } from './ui'

const SIGNAL: Record<string, Signal & { format: (n: number) => string; floor: number }> = {
  latency_p95: { key: 'p95_ms', name: 'p95', color: '#4d9eff', format: duration, floor: 50 },
  error_rate: { key: 'error_rate', name: 'errors', color: '#ff5368', format: percent, floor: 0.02 },
  request_rate: { key: 'rps', name: 'req/s', color: '#55e5ff', format: (n) => n.toFixed(1), floor: 1 },
  cpu: { key: 'cpu_pct', name: 'CPU', color: '#4d9eff', format: (n) => `${n.toFixed(0)}%`, floor: 20 },
  memory: { key: 'memory_pct', name: 'memory', color: '#9aabc0', format: (n) => `${n.toFixed(0)}%`, floor: 20 },
}

/** The telemetry behind one piece of evidence, read from storage again. It is not a copy that
 *  the model or the report wrote. */
export function EvidenceSource({ item, evidence, onClose }: { item: EvidenceItem; evidence: Evidence; onClose: () => void }) {
  return (
    <section aria-label={`Source of ${item.id}`} className="border-b border-accent/50 bg-panel">
      <header className="flex items-center justify-between gap-3 px-4 pt-3">
        <h2 className="text-sm font-medium">
          <span className="readout mr-2 text-accent">{item.id}</span>
          {titleOf(item)}
        </h2>
        <button type="button" aria-label="Close the evidence" className="grid size-7 place-items-center text-soft hover:text-ink" onClick={onClose}>
          <X size={15} />
        </button>
      </header>
      <div className="px-4 pt-2 pb-4">
        {item.kind === 'metric' && <MetricSource item={item} evidence={evidence} />}
        {item.kind === 'log' && <LogSource item={item} evidence={evidence} />}
        {item.kind === 'deployment' && (
          <p className="text-[13px]">
            Version <span className="readout">{item.version}</span>
            {item.commit && <>, commit <span className="readout">{item.commit.slice(0, 12)}</span></>}, deployed {dateTime(item.at)}.
            {item.description && <span className="block text-soft">{item.description}</span>}
          </p>
        )}
        {item.kind === 'dependency' && <p className="text-[13px]">{item.caller} reports in its heartbeat that it depends on {item.callee}.</p>}
        {item.kind === 'history' && (
          <dl className="space-y-1 text-[13px]">
            <div><dt className="inline text-soft">Confirmed cause: </dt><dd className="inline">{item.confirmed_cause}</dd></div>
            <div><dt className="inline text-soft">Fix: </dt><dd className="inline">{item.resolution}</dd></div>
            <div className="text-soft">{dateTime(item.occurred_at)}{item.sample && ', sample record'}. A similar incident can have a different cause.</div>
          </dl>
        )}
      </div>
    </section>
  )
}

export function titleOf(item: EvidenceItem): string {
  if (item.kind === 'metric') return `${metricName[item.metric]} on ${item.service}`
  if (item.kind === 'log') return `${item.count} similar logs from ${item.service}`
  if (item.kind === 'deployment') return `${item.service} deployed ${item.version}`
  if (item.kind === 'dependency') return `${item.caller} calls ${item.callee}`
  return item.title
}

function MetricSource({ item, evidence }: { item: EvidenceItem & { kind: 'metric' }; evidence: Evidence }) {
  const [hover, setHover] = useState<number | null>(null)
  const services = useProject<Service[]>('metrics', 'services')
  const id = services.data?.find((s) => s.name === item.service)?.id
  const params = { service_id: id, from: evidence.window.start, to: evidence.window.end }
  const series = useProject<Series>('metrics', id ? 'metrics/series' : null, params)
  const anomalies = useProject<Anomaly[]>('anomalies', id ? 'anomalies' : null, params)
  const signal = SIGNAL[item.metric]
  return (
    <Result query={series} lines={4}>
      {(data) => (
        <>
          <Trace points={data.points} signals={[signal]} label={metricName[item.metric]} format={signal.format} floor={signal.floor} height={96} anomalies={anomalies.data?.filter((a) => a.metric === item.metric)} hover={hover} onHover={setHover} axis />
          <p className="num mt-2 text-[13px] text-soft">
            {metricValue(item.metric, item.before)} before, {metricValue(item.metric, item.during)} during the incident.
          </p>
        </>
      )}
    </Result>
  )
}

function LogSource({ item, evidence }: { item: EvidenceItem & { kind: 'log' }; evidence: Evidence }) {
  const window = { from: evidence.window.start, to: evidence.window.end }
  const logs = useProject<LogPage>('logs-evidence', 'logs', { ...window, group_id: item.log_group_id, limit: '6' })
  return (
    <>
      <Result query={logs} lines={4} isEmpty={(p) => p.items.length === 0} empty={<p className="text-[13px] text-soft">The original logs have expired. The evidence keeps this example: <span className="readout">{item.example ?? item.template}</span></p>}>
        {(page) => (
          <ul className="divide-y divide-line border-y border-line font-mono text-xs leading-5">
            {page.items.map((l) => (
              <li key={l.id}>
                <details>
                  <summary className="flex cursor-pointer gap-3 py-1">
                    <time className="shrink-0 text-soft">{time(l.ts)}</time>
                    <LevelTag value={l.level} />
                    <span className="min-w-0 break-words">{l.message}</span>
                  </summary>
                  <pre className="overflow-x-auto pb-2 pl-20 text-soft">{JSON.stringify({ trace_id: l.trace_id, ...l.attributes }, null, 2)}</pre>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Result>
      <Link className="mt-2 inline-block text-[13px] text-accent hover:underline" to={`/telemetry?group=${item.log_group_id}&from=${encodeURIComponent(window.from)}&to=${encodeURIComponent(window.to)}`}>
        Open all {item.count} logs
      </Link>
    </>
  )
}

interface Statement {
  id: string
  text: string
  ids: string[]
  lead?: boolean
}
/** What the run states, and the evidence each statement cites. */
export function statementsOf(run: Investigation): Statement[] {
  if (run.mode === 'ai') {
    const r = run.result
    return [
      ...(r.probable_cause ? [{ id: 'cause', text: r.probable_cause.statement, ids: r.probable_cause.evidence_ids, lead: true }] : []),
      ...r.supporting_evidence.map((c, i) => ({ id: `s${i}`, text: c.statement, ids: c.evidence_ids })),
      ...(r.potential_impact ? [{ id: 'impact', text: r.potential_impact.statement, ids: r.potential_impact.evidence_ids }] : []),
    ]
  }
  if (run.mode === 'evidence_only') return run.result.timeline.slice(0, 10).map((e, i) => ({ id: `t${i}`, text: `${time(e.at)} ${e.text}`, ids: e.evidence_ids }))
  return []
}

const KIND = { metric: '#4d9eff', log: '#ff5368', deployment: '#f2b85b', dependency: '#64748b', history: '#35d6a0' }
const servicesOf = (i: EvidenceItem) => (i.kind === 'dependency' ? [i.caller, i.callee] : i.kind === 'history' ? [] : [i.service])

/** Statements, the evidence they cite, and the services it came from. Point at anything to see
 *  only what it is connected to. */
export function EvidenceGraph({ run, active, onOpen }: { run: Investigation; active: string | null; onOpen: (item: EvidenceItem) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const width = Math.max(620, useWidth(box))
  const [over, setOver] = useState<string | null>(null)
  if (!run.evidence) return null
  const statements = statementsOf(run)
  const cited = new Set(statements.flatMap((s) => s.ids))
  // Cited evidence first. The rest was collected and is shown, because leaving it out would hide
  // what the statements ignore.
  const items = [...run.evidence.items].sort((a, b) => Number(cited.has(b.id)) - Number(cited.has(a.id)))
  const names = [...new Set(items.flatMap(servicesOf))]
  const [STATEMENT, ITEM, SERVICE] = [54, 26, 34]
  const height = Math.max(statements.length * STATEMENT, items.length * ITEM, names.length * SERVICE) + 8
  const spread = (i: number, n: number, h: number) => (height - n * h) / 2 + i * h + h / 2
  const x = { a: width * 0.42, b: width * 0.52, c: width * 0.74, d: width * 0.86 }
  const links = [
    ...statements.flatMap((s, i) => s.ids.flatMap((id) => {
      const j = items.findIndex((e) => e.id === id)
      return j < 0 ? [] : [{ from: `s:${s.id}`, to: `e:${id}`, x1: x.a, y1: spread(i, statements.length, STATEMENT), x2: x.b, y2: spread(j, items.length, ITEM), color: run.mode === 'ai' ? '#9875ff' : '#4d9eff' }]
    })),
    ...items.flatMap((e, j) => servicesOf(e).map((n) => ({ from: `e:${e.id}`, to: `v:${n}`, x1: x.c, y1: spread(j, items.length, ITEM), x2: x.d, y2: spread(names.indexOf(n), names.length, SERVICE), color: '#3d5876' }))),
  ]
  const near = new Set<string>()
  const focus = over ?? (active ? `e:${active}` : null)
  if (focus) {
    near.add(focus)
    for (const l of links) if (l.from === focus || l.to === focus) near.add(l.from).add(l.to)
    // From a statement, continue through its evidence to the services.
    if (focus.startsWith('s:')) for (const l of links) if (near.has(l.from) && l.to.startsWith('v:')) near.add(l.to)
  }
  const lit = (id: string) => !focus || near.has(id)
  const on = (id: string) => ({ onPointerEnter: () => setOver(id), onPointerLeave: () => setOver(null), onFocus: () => setOver(id), onBlur: () => setOver(null) })
  return (
    <div ref={box} className="overflow-x-auto">
      <div className="relative" style={{ width, height: height + 24 }}>
        {(['Statements', 'Evidence', 'Services'] as const).map((t, i) => (
          <span key={t} className="tag absolute top-0" style={{ left: [0, x.b, x.d][i] }}>{t}</span>
        ))}
        <svg width={width} height={height} className="absolute top-6 left-0" aria-hidden>
          {links.map((l) => {
            const mid = (l.x1 + l.x2) / 2
            const strong = focus && near.has(l.from) && near.has(l.to)
            return <path key={`${l.from}${l.to}`} d={`M${l.x1} ${l.y1}C${mid} ${l.y1} ${mid} ${l.y2} ${l.x2} ${l.y2}`} fill="none" stroke={l.color} strokeWidth={strong ? 2 : 1} opacity={focus ? (strong ? 1 : 0.1) : 0.5} />
          })}
        </svg>
        {statements.map((s, i) => (
          <p key={s.id} {...on(`s:${s.id}`)} className={clsx('absolute flex items-center border-r-2 pr-3 text-[12.5px] leading-[1.3] transition-opacity', run.mode === 'ai' ? 'border-ai' : 'border-accent', s.lead && 'font-medium', !lit(`s:${s.id}`) && 'opacity-30')} style={{ top: 24 + spread(i, statements.length, STATEMENT) - 23, height: 46, width: x.a }}>
            <span className="line-clamp-3" title={s.text}>{s.text}</span>
          </p>
        ))}
        {items.map((e, j) => (
          <button key={e.id} type="button" {...on(`e:${e.id}`)} onClick={() => onOpen(e)} aria-label={`Show evidence ${e.id}: ${titleOf(e)}`} className={clsx('absolute flex items-center gap-2 border-l-2 px-2 text-left text-xs transition-opacity hover:bg-raised', active === e.id ? 'bg-raised' : 'bg-panel', !lit(`e:${e.id}`) ? 'opacity-25' : !cited.has(e.id) && !focus && 'opacity-55')} style={{ top: 24 + spread(j, items.length, ITEM) - 11, height: 22, left: x.b, width: x.c - x.b, borderColor: KIND[e.kind] }}>
            <span className="readout w-6 shrink-0">{e.id}</span>
            <span className="truncate text-soft">{e.kind === 'metric' ? metricName[e.metric] : e.kind === 'log' ? `${e.count}× ${e.level.toLowerCase()}` : e.kind === 'dependency' ? 'dependency' : e.kind === 'deployment' ? e.version : 'past incident'}</span>
          </button>
        ))}
        {names.map((n, i) => (
          <p key={n} {...on(`v:${n}`)} className={clsx('absolute truncate pl-2 text-[13px] transition-opacity', !lit(`v:${n}`) && 'opacity-25')} style={{ top: 24 + spread(i, names.length, SERVICE) - 10, left: x.d, width: width - x.d }}>
            {n}
          </p>
        ))}
      </div>
    </div>
  )
}
