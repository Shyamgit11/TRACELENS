import clsx from 'clsx'
import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import { EvidenceGraph, EvidenceSource } from '../components/Evidence'
import { InvestigationById, InvestigationView, OutcomeTag, Progress } from '../components/Investigation'
import { Split } from '../components/Split'
import { Button, Empty, FormError, Region, Result, Select } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useChange, useProject } from '../hooks/useData'
import { useKeep } from '../hooks/useRange'
import type { EvidenceItem, Incident, Investigation, InvestigationSummary, Pipeline } from '../types'
import { ago, duration, number } from '../utils/format'

export default function Investigator() {
  const { canEdit } = useAuth()
  const runs = useProject<InvestigationSummary[]>('investigations', 'investigations')
  const incidents = useProject<Incident[]>('incidents', 'incidents')
  const pipeline = useProject<Pipeline>('pipeline', 'pipeline')
  const start = useChange<string, Investigation>('POST', (id) => `incidents/${id}/investigations`, ['investigations'])
  const [chosen, setChosen] = useState<string[]>([])
  const [comparing, setComparing] = useState(false)
  const shown = chosen.length ? chosen : runs.data?.[0] ? [runs.data[0].id] : []
  const pick = (id: string) =>
    setChosen(!comparing ? [id] : shown.includes(id) ? shown.filter((x) => x !== id) : [...shown, id].slice(-2))
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const id = String(new FormData(e.currentTarget).get('incident'))
    start.mutate(id, { onSuccess: (run) => { setComparing(false); setChosen([run.id]) } })
  }

  const list = (
    <div>
      <header className="border-b border-line p-4">
        <h1 className="text-xl leading-6 font-medium tracking-[-0.015em]">AI investigator</h1>
        <p className="mt-2 text-[13px] text-soft">Every statement must cite stored telemetry, and code checks each citation. The result is a hypothesis to test.</p>
        {pipeline.data?.ai === 'off' && <p className="mt-2 border-l-2 border-edge pl-2.5 text-[13px] text-soft">No AI provider is configured. Runs produce an evidence report without a hypothesis.</p>}
        {canEdit && (
          <form onSubmit={submit} className="mt-4 space-y-2">
            <Select name="incident" aria-label="Incident to investigate" required disabled={!incidents.data?.length}>
              {incidents.data?.map((i) => (
                <option key={i.id} value={i.id}>#{i.number} {i.title}</option>
              ))}
            </Select>
            <FormError error={start.error} />
            <Button type="submit" tone="primary" className="w-full" disabled={start.isPending || !incidents.data?.length}>Investigate</Button>
          </form>
        )}
      </header>
      <Region
        title="Runs"
        aside={
          <button type="button" aria-pressed={comparing} disabled={(runs.data?.length ?? 0) < 2} className="hover:text-ink disabled:opacity-50" onClick={() => { setChosen(shown.slice(0, 1)); setComparing(!comparing) }}>
            {comparing ? 'Stop comparing' : 'Compare two'}
          </button>
        }
      >
        {comparing && <p className="px-4 pb-2 text-xs text-accent">Choose two runs</p>}
        <Result query={runs} empty={<Empty title="No investigations yet">One starts by itself when an incident is detected.</Empty>}>
          {(all) => (
            <ul>
              {all.map((r) => (
                <li key={r.id}>
                  <button type="button" aria-pressed={shown.includes(r.id)} onClick={() => pick(r.id)} className={clsx('block w-full px-4 py-2.5 text-left text-[13px] hover:bg-raised', shown.includes(r.id) && 'bg-raised shadow-[inset_2px_0_#9875ff]')}>
                    <span className="flex justify-between gap-2">
                      <span className="truncate font-medium">#{r.incident_number} {r.incident_title}</span>
                      <span className="num shrink-0 text-xs text-soft">{ago(r.created_at)}</span>
                    </span>
                    {r.result.statement && <span className="mt-0.5 line-clamp-2 text-soft">{r.result.statement}</span>}
                    <span className="mt-1 flex flex-wrap items-center gap-x-3">
                      <OutcomeTag mode={r.mode} status={r.status} />
                      {r.status === 'completed' && <span className="num text-xs text-soft">{r.evidence.count} evidence items</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Result>
      </Region>
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col xl:h-[calc(100dvh-var(--header))] xl:flex-none">
      {shown.length === 2 ? (
        <div className="grid min-h-0 flex-1 divide-line max-xl:divide-y xl:grid-cols-[18rem_minmax(0,1fr)_minmax(0,1fr)] xl:divide-x">
          <div className="xl:overflow-y-auto">{list}</div>
          {shown.map((id) => <div key={id} className="min-w-0 xl:overflow-y-auto"><InvestigationById id={id} stacked /></div>)}
        </div>
      ) : shown[0] ? (
        <Workstation key={shown[0]} id={shown[0]} list={list} />
      ) : (
        <div className="grid flex-1 xl:grid-cols-[18rem_1fr]">
          {list}
          <Empty title="Nothing to show yet" />
        </div>
      )}
    </div>
  )
}

const KINDS: [EvidenceItem['kind'], string][] = [['metric', 'metrics'], ['log', 'log groups'], ['deployment', 'deployments'], ['dependency', 'dependencies'], ['history', 'past incidents']]

function Workstation({ id, list }: { id: string; list: React.ReactNode }) {
  const keep = useKeep()
  const run = useProject<Investigation>('investigations', `investigations/${id}`)
  const [item, setItem] = useState<EvidenceItem | null>(null)
  return (
    <Split
      id="investigator"
      start={[288, 440]}
      left={list}
      centre={
        <Result query={run}>
          {(r) => (
            <>
              <header className="border-b border-line p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <h2 className="text-lg leading-6 font-medium"><Link className="hover:underline" to={keep(`/incidents/${r.incident_id}`)}>#{r.incident_number} {r.incident_title}</Link></h2>
                  <OutcomeTag mode={r.mode} status={r.status} />
                </div>
                <div className="mt-3"><Progress run={r} /></div>
                {r.evidence && (
                  <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                    {KINDS.map(([kind, name]) => (
                      <div key={kind} className="flex items-baseline gap-1.5">
                        <dd className="readout text-lg leading-6">{r.evidence?.items.filter((i) => i.kind === kind).length}</dd>
                        <dt className="text-xs text-soft">{name}</dt>
                      </div>
                    ))}
                  </dl>
                )}
              </header>
              {item && r.evidence && <EvidenceSource key={item.id} item={item} evidence={r.evidence} onClose={() => setItem(null)} />}
              {r.evidence && r.mode && (
                <Region title="How the statements connect to the evidence" aside="Faded items were collected but not cited">
                  <div className="px-4 pt-2 pb-5"><EvidenceGraph run={r} active={item?.id ?? null} onOpen={setItem} /></div>
                </Region>
              )}
              <Region title="About this run">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-2 px-4 pb-4 text-[13px] sm:grid-cols-4">
                  {([
                    ['Model', r.model ?? 'None'],
                    ['Instructions', r.prompt_version ?? '–'],
                    ['Took', r.duration_ms == null ? '–' : duration(r.duration_ms)],
                    ['Tokens', r.tokens_in == null ? '–' : `${number(r.tokens_in)} in, ${number(r.tokens_out)} out`],
                    ['Cost', r.cost_usd == null ? 'Not configured' : `$${r.cost_usd.toFixed(4)}`],
                    ['Sent again', `${r.redeliveries}×`],
                  ] as const).map(([name, value]) => <div key={name}><dt className="tag">{name}</dt><dd className="num">{value}</dd></div>)}
                </dl>
              </Region>
            </>
          )}
        </Result>
      }
      right={<Result query={run}>{(r) => <InvestigationView run={r} stacked onOpen={setItem} />}</Result>}
    />
  )
}
