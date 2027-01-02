import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { EvidenceSource } from '../components/Evidence'
import { InvestigationById } from '../components/Investigation'
import { Split } from '../components/Split'
import { Trace } from '../components/Trace'
import { Button, Dialog, Empty, Field, FormError, Region, Result, Select, SeverityTag, SimulatedTag, StatusTag } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useChange, useProject } from '../hooks/useData'
import { useKeep } from '../hooks/useRange'
import { Constellation } from '../scene/Constellation'
import type { Anomaly, AppEvent, Evidence, EvidenceItem, IncidentDetail, IncidentEvent, InvestigationSummary, Member, Series, Severity, Similar, Status, Topology } from '../types'
import { ago, dateTime, duration, metricName, metricValue, percent, span, time } from '../utils/format'
import { DetectionOrder, detectionOrder } from './Infrastructure'

const VERB: Record<Status, string> = { open: 'Move back to open', investigating: 'Start investigating', resolved: 'Resolve', closed: 'Close' }
const TOPICS = ['incidents', 'events', 'metrics']
const area = 'w-full rounded-md border border-edge/70 bg-page p-2.5 text-[13px] placeholder:text-soft'

export default function IncidentPage() {
  const { id = '' } = useParams()
  const incident = useProject<IncidentDetail>('incidents', `incidents/${id}`)
  return <Result query={incident}>{(data) => <Detail key={data.id} incident={data} />}</Result>
}

function Detail({ incident: i }: { incident: IncidentDetail }) {
  const { canEdit } = useAuth()
  const keep = useKeep()
  const navigate = useNavigate()
  const [remembering, setRemembering] = useState(false)
  const members = useProject<Member[]>('members', 'members')
  const runs = useProject<InvestigationSummary[]>('investigations', 'investigations', { incident_id: i.id })
  const [runId, setRunId] = useState<string | null>(null)
  const update = useChange<object, IncidentDetail>('PATCH', `incidents/${i.id}`, TOPICS)
  const start = useChange('POST', `incidents/${i.id}/investigations`, ['investigations'])
  const patch = (changes: object, after?: () => void) => update.mutate({ version: i.version, ...changes }, { onSuccess: after })
  const latest = runs.data?.[0]?.id
  useEffect(() => setRunId(null), [latest])
  const shown = runId ?? latest
  const running = runs.data?.some((r) => r.status === 'queued' || r.status === 'running')
  // Fixed until the incident itself changes. A time that moved with every render would be a new
  // query every time.
  const { from, to, near } = useMemo(
    () => ({
      from: new Date(Date.parse(i.detected_at) - 10 * 60_000).toISOString(),
      near: new Date(Date.parse(i.detected_at) - 60_000).toISOString(),
      to: new Date(Math.min(Date.now(), Date.parse(i.last_activity_at) + 5 * 60_000)).toISOString(),
    }),
    [i.detected_at, i.last_activity_at],
  )
  const window = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
  const order = useMemo(() => detectionOrder(i), [i])
  const topology = useProject<Topology>('incident-topology', 'services/topology', { from: near, to })
  const [source, setSource] = useState<{ item: EvidenceItem; evidence: Evidence } | null>(null)
  const centre = useRef<HTMLDivElement>(null)
  const reveal = (item: EvidenceItem, evidence: Evidence) => {
    setSource({ item, evidence })
    centre.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    centre.current?.parentElement?.scrollTo?.({ top: 0, behavior: 'smooth' })
  }

  const details = (
    <div>
      <header className="border-b border-line px-4 py-4">
        <p className="readout text-xs text-soft">Incident #{i.number}</p>
        <h1 className="mt-1 text-xl leading-6 font-medium tracking-[-0.015em] text-balance">{i.title}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <StatusTag value={i.status} />
          <SeverityTag value={i.severity} />
          {i.is_simulated && <SimulatedTag />}
        </p>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
          <div><dt className="tag">Detected</dt><dd title={dateTime(i.detected_at)}>{ago(i.detected_at)}</dd></div>
          <div><dt className="tag">{i.resolved_at ? 'Lasted' : 'Open for'}</dt><dd className="num">{span(i.detected_at, i.resolved_at)}</dd></div>
        </dl>
        {canEdit && (
          <div className="mt-4 flex flex-wrap gap-2">
            {i.allowed_statuses.map((s) => (
              <Button key={s} tone={s === 'resolved' || s === 'closed' ? 'primary' : 'plain'} disabled={update.isPending} onClick={() => patch({ status: s }, s === 'resolved' ? () => setRemembering(true) : undefined)}>
                {VERB[s]}
              </Button>
            ))}
          </div>
        )}
        {update.error && <div className="mt-3"><FormError error={update.error} /></div>}
      </header>
      <div className="space-y-3 border-b border-line p-4">
        <Field label="Assigned to">
          <Select disabled={!canEdit || update.isPending} value={i.assignee?.id ?? ''} onChange={(e) => patch({ assignee_id: e.target.value || null })}>
            <option value="">Nobody</option>
            {members.data?.filter((m) => m.role !== 'viewer').map((m) => (
              <option key={m.user.id} value={m.user.id}>{m.user.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Severity">
          <Select disabled={!canEdit || update.isPending} value={i.severity} onChange={(e) => patch({ severity: e.target.value as Severity })}>
            {['low', 'medium', 'high', 'critical'].map((s) => (
              <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
            ))}
          </Select>
        </Field>
        {i.description && <p className="text-[13px] whitespace-pre-wrap text-soft">{i.description}</p>}
      </div>
      <Region title="Affected services">
        <div className="px-4 pb-3"><DetectionOrder order={order} /></div>
        {order.length > 1 && <p className="px-4 pb-3 text-xs text-soft">Equal numbers were detected at the same moment. The order does not prove what caused what.</p>}
      </Region>
      <Region title="Anomalies">
        {i.anomalies.length === 0 ? (
          <p className="px-4 pb-3 text-[13px] text-soft">None linked. This incident was opened by hand.</p>
        ) : (
          <ul className="pb-2">{i.anomalies.map((a) => <AnomalyRow key={a.id} anomaly={a} canEdit={canEdit} />)}</ul>
        )}
      </Region>
      <p className="flex flex-wrap gap-x-4 gap-y-1 p-4 text-[13px]">
        <Link className="text-accent hover:underline" to={`/telemetry?${window}&level=ERROR&level=CRITICAL`}>Errors at that time</Link>
        <Link className="text-accent hover:underline" to={`/?${window}`}>Command centre at that time</Link>
      </p>
    </div>
  )

  const investigation = (
    <div>
      <Region
        title="Investigation"
        aside={
          <span className="flex items-center gap-2">
            {runs.data && runs.data.length > 1 && (
              <Select className="h-7 w-auto" aria-label="Investigation run" value={shown} onChange={(e) => setRunId(e.target.value)}>
                {runs.data.map((r) => (
                  <option key={r.id} value={r.id}>
                    {time(r.created_at)}, {r.mode === 'ai' ? 'AI' : r.mode ? 'evidence only' : r.status}
                  </option>
                ))}
              </Select>
            )}
            {canEdit && (
              <Button className="h-7" disabled={running || start.isPending} onClick={() => start.mutate()}>
                {runs.data?.length ? 'Run again' : 'Investigate'}
              </Button>
            )}
          </span>
        }
      >
        {start.error && <div className="px-4 pt-3"><FormError error={start.error} /></div>}
        <Result query={runs} empty={<Empty title="Not investigated yet">Investigating collects the logs, metrics, deployments and past incidents around this one.</Empty>}>
          {() => (shown ? <InvestigationById key={shown} id={shown} stacked onOpen={reveal} /> : null)}
        </Result>
      </Region>
      <SimilarPanel incident={i} onRemember={canEdit && !i.has_memory && (i.status === 'resolved' || i.status === 'closed') ? () => setRemembering(true) : undefined} keep={keep} />
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col xl:h-[calc(100dvh-var(--header))] xl:flex-none">
      <Split
        id="incident"
        left={details}
        right={investigation}
        centre={
          <div ref={centre}>
            {source && <EvidenceSource key={source.item.id} {...source} onClose={() => setSource(null)} />}
            {topology.data && topology.data.services.length > 0 && (
              <Constellation data={topology.data} seconds={Math.max(60, (Date.parse(to) - Date.parse(i.detected_at)) / 1000 + 60)} updatedAt={topology.dataUpdatedAt} live={false} order={order} focus={order.map((o) => o.name)} onSelect={(id) => id && navigate(keep('/infrastructure', { service: id, incident: i.id }))} className="h-[22rem] border-b border-line" />
            )}
            <Signals incident={i} from={from} to={to} />
            <Timeline incident={i} canEdit={canEdit} from={from} to={to} />
          </div>
        }
      />
      {remembering && !i.has_memory && <MemoryDialog incident={i} onClose={() => setRemembering(false)} />}
    </div>
  )
}

const PATTERN = { developing: 'Still developing', spike: 'Short spike', sustained: 'Lasting change', severe: 'Severe, lasting change' }
const METHOD: Record<string, string> = { robust_z: 'z-score', isolation_forest: 'Isolation Forest', ewma: 'moving average', fixed_threshold: 'fixed limit' }

function AnomalyRow({ anomaly: a, canEdit }: { anomaly: Anomaly; canEdit: boolean }) {
  const judge = useChange<{ verdict: string | null }>('PUT', `anomalies/${a.id}/verdict`, ['incidents', 'anomalies', 'quality'])
  return (
    <li className="px-4 py-2 text-[13px]">
      <p className="flex justify-between gap-2">
        <span>{metricName[a.metric]}, {a.service}</span>
        <SeverityTag value={a.severity} />
      </p>
      <p className="num text-soft">
        {metricValue(a.metric, a.observed)}{a.baseline_median != null && `, normally ${metricValue(a.metric, a.baseline_median)}`}
      </p>
      <p className="text-xs text-soft">{PATTERN[a.pattern]}. Found by {METHOD[a.method] ?? a.method}.</p>
      {canEdit && (
        <div role="group" aria-label="Was this detection right?" className="mt-1 flex gap-3 text-xs">
          {([['real', 'Real problem'], ['false_alarm', 'False alarm']] as const).map(([value, label]) => (
            <button key={value} type="button" disabled={judge.isPending} aria-pressed={a.verdict === value} onClick={() => judge.mutate({ verdict: a.verdict === value ? null : value })} className="border-b border-transparent text-soft hover:text-ink aria-pressed:border-accent aria-pressed:text-ink">
              {label}
            </button>
          ))}
        </div>
      )}
    </li>
  )
}

/** The main metrics of the affected services around the incident, with one cursor. */
function Signals({ incident, from, to }: { incident: IncidentDetail; from: string; to: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const params = { from, to, service_id: incident.service_id }
  const series = useProject<Series>('metrics', 'metrics/series', params)
  const mine = (metric: string) => incident.anomalies.filter((a) => a.metric === metric && a.service === incident.service)
  const marks = [
    { at: Date.parse(incident.detected_at), label: 'Detected', color: '#ff5368' },
    ...(incident.resolved_at ? [{ at: Date.parse(incident.resolved_at), label: 'Resolved', color: '#35d6a0' }] : []),
  ]
  return (
    <Region title={`${incident.service} around the incident`} aside="Dashed red line: detected">
      <Result query={series} lines={4}>
        {({ points }) => {
          const shared = { points, hover, onHover: setHover, marks, height: 64, axis: true }
          return (
            <div className="grid gap-x-6 gap-y-3 px-4 pb-4 sm:grid-cols-3">
              <Trace {...shared} label="Error rate" format={percent} floor={0.02} anomalies={mine('error_rate')} signals={[{ key: 'error_rate', name: 'errors', color: '#ff5368' }]} />
              <Trace {...shared} label="Latency" format={duration} floor={50} anomalies={mine('latency_p95')} signals={[{ key: 'p95_ms', name: 'p95', color: '#4d9eff' }]} />
              <Trace {...shared} label="Requests per second" format={(n) => n.toFixed(1)} floor={1} anomalies={mine('request_rate')} signals={[{ key: 'rps', name: 'req/s', color: '#55e5ff' }]} />
            </div>
          )
        }}
      </Result>
    </Region>
  )
}

interface Entry {
  key: string
  at: string
  tone: string
  kind: string
  content: ReactNode
}

/** What people did and what the telemetry did, in one order. */
function Timeline({ incident, canEdit, from, to }: { incident: IncidentDetail; canEdit: boolean; from: string; to: string }) {
  const events = useProject<IncidentEvent[]>('incidents', `incidents/${incident.id}/events`)
  const around = useProject<AppEvent[]>('events', 'events', { from, to, limit: '100' })
  const add = useChange<{ body: string }>('POST', `incidents/${incident.id}/events`, ['incidents', 'events'])
  const [note, setNote] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    add.mutate({ body: note }, { onSuccess: () => setNote('') })
  }
  const groups = Object.values(
    incident.logs.filter((l) => l.level === 'ERROR' || l.level === 'CRITICAL').reduce<Record<string, { first: (typeof incident.logs)[number]; count: number }>>((all, l) => {
      // Numbers and IDs differ between otherwise equal messages.
      const key = `${l.service_name} ${l.message.replace(/[0-9a-f-]{8,}|\d+/g, '#')}`
      all[key] = { first: all[key]?.first ?? l, count: (all[key]?.count ?? 0) + 1 }
      return all
    }, {}),
  )
  const entries: Entry[] = [
    ...(events.data ?? []).map((e) => ({
      key: e.id,
      at: e.created_at,
      tone: e.kind === 'opened' ? 'bg-bad' : e.kind === 'recovered' ? 'bg-good' : e.kind === 'investigation' ? 'bg-ai' : 'bg-edge',
      kind: e.kind === 'note' ? 'Note' : 'Incident',
      content:
        e.kind === 'note' ? (
          <>
            <b className="font-medium">{e.actor?.name ?? 'Former member'}</b>
            <p className="mt-1 bg-raised px-3 py-2 whitespace-pre-wrap">{e.body}</p>
          </>
        ) : (
          <>{e.body}{e.actor && <span className="text-soft"> by {e.actor.name}</span>}</>
        ),
    })),
    ...incident.anomalies.map((a) => ({ key: a.id, at: a.detected_at, tone: 'bg-warn', kind: 'Anomaly', content: <>{metricName[a.metric]} on {a.service} left its normal range: {metricValue(a.metric, a.observed)} at its worst</> })),
    ...(around.data ?? []).filter((e) => e.kind === 'deployment').map((e) => ({ key: `${e.ts}${e.service}`, at: e.ts, tone: 'bg-accent', kind: 'Deploy', content: <>{e.service}: {e.title}</> })),
    ...groups.map(({ first, count }) => ({
      key: `log${first.log_entry_id}`,
      at: first.ts,
      tone: 'bg-bad',
      kind: 'Logs',
      content: (
        <>
          <span className="text-soft">{first.service_name}, {count} saved</span>
          <span className="block font-mono text-xs break-words">{first.message}</span>
        </>
      ),
    })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  return (
    <Region title="Timeline">
      <div className="px-4 pb-4">
        <Result query={events}>
          {() => (
            <ol className="text-[13px]">
              {entries.map((e) => (
                <li key={e.key} className="grid grid-cols-[4.2rem_4rem_0.5rem_minmax(0,1fr)] gap-x-2 border-t border-line/60 py-1.5 first:border-t-0">
                  <time className="readout text-xs leading-5 text-soft">{time(e.at)}</time>
                  <span className="text-xs leading-5 text-soft">{e.kind}</span>
                  <span className={`mt-1.5 size-2 rounded-full ${e.tone}`} aria-hidden />
                  <div className="min-w-0">{e.content}</div>
                </li>
              ))}
            </ol>
          )}
        </Result>
        {canEdit && (
          <form onSubmit={submit} className="mt-4 space-y-2">
            <textarea className={area} rows={2} maxLength={5000} aria-label="Note" placeholder="What did you check, and what did you find?" value={note} onChange={(e) => setNote(e.target.value)} />
            <FormError error={add.error} />
            <Button type="submit" disabled={!note.trim() || add.isPending}>Add note</Button>
          </form>
        )}
      </div>
    </Region>
  )
}

function SimilarPanel({ incident, onRemember, keep }: { incident: IncidentDetail; onRemember?: () => void; keep: (p: string) => string }) {
  const similar = useProject<Similar[]>('incidents', `incidents/${incident.id}/similar`)
  return (
    <Region title="Similar past incidents">
      {onRemember && (
        <div className="border-b border-line p-4 text-[13px]">
          <p className="mb-2">Record what really caused this, so the next investigation can learn from it.</p>
          <Button onClick={onRemember}>Record cause</Button>
        </div>
      )}
      <Result query={similar} lines={2} empty={<p className="p-4 text-[13px] text-soft">Nothing similar has been recorded.</p>}>
        {(list) => (
          <ul className="divide-y divide-line">
            {list.map((s) => (
              <li key={s.memory_id} className="px-4 py-2.5 text-[13px]">
                <p className="flex items-baseline justify-between gap-2">
                  {s.incident_id ? <Link className="font-medium hover:underline" to={keep(`/incidents/${s.incident_id}`)}>{s.title}</Link> : <span className="font-medium">{s.title}</span>}
                  <span className="num text-xs text-soft">{percent(s.similarity)} match</span>
                </p>
                <p className="mt-1"><span className="text-soft">Cause: </span>{s.cause}</p>
                <p><span className="text-soft">Fix: </span>{s.resolution}</p>
                <p className="mt-0.5 text-xs text-soft">{dateTime(s.occurred_at)}{s.is_sample && ', sample record'}</p>
              </li>
            ))}
          </ul>
        )}
      </Result>
    </Region>
  )
}

function MemoryDialog({ incident, onClose }: { incident: IncidentDetail; onClose: () => void }) {
  const save = useChange<object>('POST', `incidents/${incident.id}/memory`, ['incidents'])
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    save.mutate(Object.fromEntries(new FormData(e.currentTarget)), { onSuccess: onClose })
  }
  return (
    <Dialog title="What caused it?" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-[13px] text-soft">Record only what you confirmed. Future investigations treat this as fact.</p>
        <Field label="Confirmed cause"><textarea name="cause" required maxLength={5000} rows={3} className={area} /></Field>
        <Field label="What fixed it"><textarea name="resolution" required maxLength={5000} rows={3} className={area} /></Field>
        <FormError error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" tone="primary" disabled={save.isPending}>Record cause</Button>
          <Button tone="quiet" onClick={onClose}>Not now</Button>
        </div>
      </form>
    </Dialog>
  )
}

