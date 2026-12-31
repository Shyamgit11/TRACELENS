import { type FormEvent, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { InvestigationById } from '../components/Investigation'
import { Button, Dialog, Empty, Field, FormError, PageHeader, Panel, Result, Select, SeverityTag, SimulatedTag, StatusTag } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useChange, useProject } from '../hooks/useData'
import { useKeep } from '../hooks/useRange'
import type { IncidentDetail, IncidentEvent, InvestigationSummary, Member, Severity, Similar, Status } from '../types'
import { ago, dateTime, metricName, metricValue, percent, span, time } from '../utils/format'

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
  const from = new Date(new Date(i.detected_at).getTime() - 5 * 60_000).toISOString()
  const to = new Date(new Date(i.last_activity_at).getTime() + 5 * 60_000).toISOString()

  return (
    <>
      <PageHeader
        title={
          <>
            <span className="num mr-2 font-mono text-sm text-soft">#{i.number}</span>
            {i.title}
          </>
        }
        note={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
            <StatusTag value={i.status} />
            <SeverityTag value={i.severity} />
            <span title={dateTime(i.detected_at)}>Detected {ago(i.detected_at)}</span>
            <span className="num">{i.resolved_at ? 'Lasted' : 'Open for'} {span(i.detected_at, i.resolved_at)}</span>
            {i.is_simulated && <SimulatedTag />}
          </span>
        }
        actions={
          canEdit &&
          i.allowed_statuses.map((s) => (
            <Button key={s} tone={s === 'resolved' || s === 'closed' ? 'primary' : 'plain'} disabled={update.isPending} onClick={() => patch({ status: s }, s === 'resolved' ? () => setRemembering(true) : undefined)}>
              {VERB[s]}
            </Button>
          ))
        }
      />
      {update.error && <div className="mb-3"><FormError error={update.error} /></div>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          <Panel
            flush
            title="Investigation"
            aside={
              <>
                {runs.data && runs.data.length > 1 && (
                  <Select className="w-auto" aria-label="Investigation run" value={shown} onChange={(e) => setRunId(e.target.value)}>
                    {runs.data.map((r) => (
                      <option key={r.id} value={r.id}>
                        {time(r.created_at)}, {r.mode === 'ai' ? 'AI' : r.mode ? 'evidence only' : r.status}
                      </option>
                    ))}
                  </Select>
                )}
                {canEdit && (
                  <Button disabled={running || start.isPending} onClick={() => start.mutate()}>
                    {runs.data?.length ? 'Investigate again' : 'Investigate'}
                  </Button>
                )}
              </>
            }
          >
            {start.error && <div className="px-4 pt-3"><FormError error={start.error} /></div>}
            <Result query={runs} empty={<Empty title="Not investigated yet">Investigating collects the logs, metrics, deployments and past incidents around this one.</Empty>}>
              {() => (shown ? <InvestigationById key={shown} id={shown} /> : null)}
            </Result>
          </Panel>
          <Timeline incident={i} canEdit={canEdit} />
        </div>

        <div className="space-y-4">
          <Panel title="Details">
            <div className="space-y-3">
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
              <div className="text-[13px]">
                <p className="font-medium">Affected services</p>
                <p className="text-soft">{i.affected_services.join(', ')}</p>
              </div>
              {i.description && <p className="text-[13px] whitespace-pre-wrap text-soft">{i.description}</p>}
              <p className="flex flex-wrap gap-x-4 text-[13px]">
                <Link className="text-[#8aa5ff] hover:underline" to={`/logs?from=${from}&to=${to}&level=ERROR&level=CRITICAL`}>Errors at that time</Link>
                <Link className="text-[#8aa5ff] hover:underline" to={`/?from=${from}&to=${to}`}>Dashboard at that time</Link>
              </p>
            </div>
          </Panel>
          <Panel title="Anomalies" flush>
            {i.anomalies.length === 0 ? (
              <p className="p-4 text-[13px] text-soft">None linked. This incident was opened by hand.</p>
            ) : (
              <ul className="divide-y divide-line">
                {i.anomalies.map((a) => (
                  <li key={a.id} className="px-4 py-2 text-[13px]">
                    <p className="flex justify-between gap-2">
                      <span>{metricName[a.metric]}, {a.service}</span>
                      <SeverityTag value={a.severity} />
                    </p>
                    <p className="num text-soft">
                      {metricValue(a.metric, a.observed)}, normally {metricValue(a.metric, a.baseline_median)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <SimilarPanel incident={i} onRemember={canEdit && !i.has_memory && (i.status === 'resolved' || i.status === 'closed') ? () => setRemembering(true) : undefined} keep={keep} />
        </div>
      </div>
      {remembering && !i.has_memory && <MemoryDialog incident={i} onClose={() => setRemembering(false)} />}
    </>
  )
}

function Timeline({ incident, canEdit }: { incident: IncidentDetail; canEdit: boolean }) {
  const events = useProject<IncidentEvent[]>('incidents', `incidents/${incident.id}/events`)
  const add = useChange<{ body: string }>('POST', `incidents/${incident.id}/events`, ['incidents', 'events'])
  const [note, setNote] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    add.mutate({ body: note }, { onSuccess: () => setNote('') })
  }
  return (
    <Panel title="Timeline">
      <Result query={events}>
        {(list) => (
          <ol className="space-y-2.5 border-l border-line pl-4 text-[13px]">
            {list.map((e) => (
              <li key={e.id} className="relative">
                <span className={`absolute top-1.5 -left-[20px] size-2 rounded-full ${e.kind === 'opened' ? 'bg-bad' : e.kind === 'recovered' ? 'bg-good' : 'bg-edge'}`} aria-hidden />
                <time className="num mr-3 font-mono text-xs text-soft">{time(e.created_at)}</time>
                {e.kind === 'note' ? (
                  <>
                    <b className="font-medium">{e.actor?.name ?? 'Former member'}</b>
                    <p className="mt-1 rounded-md bg-raised px-3 py-2 whitespace-pre-wrap">{e.body}</p>
                  </>
                ) : (
                  <span>{e.body}{e.actor && <span className="text-soft"> by {e.actor.name}</span>}</span>
                )}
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
    </Panel>
  )
}

function SimilarPanel({ incident, onRemember, keep }: { incident: IncidentDetail; onRemember?: () => void; keep: (p: string) => string }) {
  const similar = useProject<Similar[]>('incidents', `incidents/${incident.id}/similar`)
  return (
    <Panel title="Similar past incidents" flush>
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
    </Panel>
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

