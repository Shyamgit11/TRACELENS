import clsx from 'clsx'
import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import { InvestigationById, OutcomeTag } from '../components/Investigation'
import { Button, Empty, FormError, PageHeader, Panel, Result, Select } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useChange, useProject } from '../hooks/useData'
import type { Incident, Investigation, InvestigationSummary } from '../types'
import { ago, duration, number } from '../utils/format'

export default function Investigator() {
  const { canEdit } = useAuth()
  const runs = useProject<InvestigationSummary[]>('investigations', 'investigations')
  const incidents = useProject<Incident[]>('incidents', 'incidents')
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

  return (
    <>
      <PageHeader
        title="AI investigator"
        note="Every claim must cite stored telemetry, and code checks that each citation exists. The result is a hypothesis for you to test."
        actions={
          <Button
            aria-pressed={comparing}
            disabled={(runs.data?.length ?? 0) < 2}
            onClick={() => { setChosen(shown.slice(0, 1)); setComparing(!comparing) }}
          >
            {comparing ? 'Stop comparing' : 'Compare two runs'}
          </Button>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="space-y-4">
          {canEdit && (
            <Panel>
              <form onSubmit={submit} className="space-y-2.5">
                <Select name="incident" aria-label="Incident to investigate" required disabled={!incidents.data?.length}>
                  {incidents.data?.map((i) => (
                    <option key={i.id} value={i.id}>#{i.number} {i.title}</option>
                  ))}
                </Select>
                <FormError error={start.error} />
                <Button type="submit" tone="primary" className="w-full" disabled={start.isPending || !incidents.data?.length}>Investigate</Button>
              </form>
            </Panel>
          )}
          <Panel title="Runs" flush aside={comparing && 'Choose two'}>
            <Result query={runs} empty={<Empty title="No investigations yet">One starts by itself when an incident is detected.</Empty>}>
              {(list) => (
                <ul className="max-h-[40rem] divide-y divide-line overflow-y-auto">
                  {list.map((r) => (
                    <li key={r.id}>
                      <button type="button" aria-pressed={shown.includes(r.id)} onClick={() => pick(r.id)} className={clsx('block w-full px-4 py-2.5 text-left text-[13px] hover:bg-raised', shown.includes(r.id) && 'bg-raised shadow-[inset_2px_0_#537bff]')}>
                        <span className="flex justify-between gap-2">
                          <span className="truncate font-medium">#{r.incident_number} {r.incident_title}</span>
                          <span className="num shrink-0 text-xs text-soft">{ago(r.created_at)}</span>
                        </span>
                        {r.result.statement && <span className="mt-0.5 line-clamp-2 text-soft">{r.result.statement}</span>}
                        <span className="mt-1 flex flex-wrap items-center gap-x-3">
                          <OutcomeTag mode={r.mode} status={r.status} />
                          {r.status === 'completed' && <span className="num text-xs text-soft">{r.evidence.count} evidence items</span>}
                          {r.mode === 'ai' && <span className="text-xs text-soft">{r.result.confidence} confidence</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Result>
          </Panel>
        </div>
        <div className={clsx('grid items-start gap-4', shown.length > 1 && 'xl:grid-cols-2')}>
          {shown.map((id) => {
            const run = runs.data?.find((r) => r.id === id)
            return (
              <Panel
                key={id}
                flush
                title={run ? <Link className="hover:underline" to={`/incidents/${run.incident_id}`}>#{run.incident_number} {run.incident_title}</Link> : 'Investigation'}
                aside={run?.duration_ms != null && (
                  <span className="num">
                    {duration(run.duration_ms)}
                    {run.tokens_in != null && `, ${number((run.tokens_in ?? 0) + (run.tokens_out ?? 0))} tokens`}
                  </span>
                )}
              >
                <InvestigationById id={id} stacked={shown.length > 1} />
              </Panel>
            )
          })}
        </div>
      </div>
    </>
  )
}
