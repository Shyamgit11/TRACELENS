import clsx from 'clsx'
import { FileText, Sparkles } from 'lucide-react'
import { motion } from 'motion/react'
import { createContext, type ReactNode, useContext, useState } from 'react'
import { Link } from 'react-router'
import { useProject } from '../hooks/useData'
import type { Evidence, EvidenceItem, EvidenceReport, Hypothesis, Investigation as Run } from '../types'
import { dateTime, metricName, metricValue, time } from '../utils/format'
import { Empty, LevelTag, Result, Tag } from './ui'

const Citation = createContext<{ active: string | null; prefix: string; open: (id: string) => void }>({
  active: null,
  prefix: '',
  open: () => {},
})

function Cite({ ids }: { ids: string[] }) {
  const { active, open } = useContext(Citation)
  return (
    <span className="ml-1 inline-flex flex-wrap gap-1 align-baseline">
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => open(id)}
          aria-label={`Show evidence ${id}`}
          className={clsx(
            'rounded border px-1 font-mono text-[11px] leading-4 transition-colors',
            active === id ? 'border-accent bg-accent text-page' : 'border-line bg-raised text-accent hover:border-accent',
          )}
        >
          {id}
        </button>
      ))}
    </span>
  )
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="mt-5 mb-1.5 text-[13px] font-medium text-soft first:mt-0">{children}</h3>
)

function HypothesisView({ result, model }: { result: Hypothesis; model: string | null }) {
  const enough = result.outcome === 'hypothesis' && result.probable_cause
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1.5 text-aitext">
          <Sparkles size={13} aria-hidden />
          AI hypothesis, not a confirmed cause
        </span>
        <span className="readout text-soft">{model}</span>
      </div>
      <Heading>{enough ? 'Probable cause' : 'Not enough evidence for a cause'}</Heading>
      <p className="border-l-2 border-ai pl-3 text-[15px]">
        {result.probable_cause?.statement ?? result.summary}
        {result.probable_cause && <Cite ids={result.probable_cause.evidence_ids} />}
      </p>
      {enough && <p className="mt-2 text-soft">{result.summary}</p>}
      <Heading>Confidence: {result.confidence}</Heading>
      <p>{result.confidence_reason}</p>
      {result.supporting_evidence.length > 0 && (
        <>
          <Heading>Supporting evidence</Heading>
          <ul className="space-y-1.5">
            {result.supporting_evidence.map((c) => (
              <li key={c.statement}>
                {c.statement}
                <Cite ids={c.evidence_ids} />
              </li>
            ))}
          </ul>
        </>
      )}
      {result.potential_impact && (
        <>
          <Heading>Potential impact</Heading>
          <p>
            {result.potential_impact.statement}
            <Cite ids={result.potential_impact.evidence_ids} />
          </p>
        </>
      )}
      {result.affected_services.length > 0 && (
        <>
          <Heading>Affected services</Heading>
          <p>{result.affected_services.join(', ')}</p>
        </>
      )}
      {result.investigation_steps.length > 0 && (
        <>
          <Heading>Check next</Heading>
          <ol className="list-decimal space-y-1 pl-5">
            {result.investigation_steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </>
      )}
      {result.remediation.length > 0 && (
        <>
          <Heading>Possible fixes</Heading>
          <ul className="space-y-2">
            {result.remediation.map((r) => (
              <li key={r.action}>
                {r.action}
                <span className="block text-soft">Risk: {r.risk}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {result.similar_cases.length > 0 && (
        <>
          <Heading>Compared with earlier incidents</Heading>
          <ul className="space-y-2">
            {result.similar_cases.map((c) => (
              <li key={c.evidence_id}>
                {c.similarity}
                <Cite ids={[c.evidence_id]} />
                <span className="block text-soft">Different: {c.difference}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {result.missing_evidence.length > 0 && (
        <>
          <Heading>Would make this clearer</Heading>
          <ul className="list-disc space-y-1 pl-5">
            {result.missing_evidence.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function ReportView({ result, reason }: { result: EvidenceReport; reason: string | null }) {
  return (
    <div>
      <p className="mb-3 inline-flex items-center gap-1.5 text-xs text-soft">
        <FileText size={13} aria-hidden />
        Evidence report, written without AI. {reason}.
      </p>
      {result.deepest_affected.length > 0 && (
        <>
          <Heading>Where to look first</Heading>
          <p className="border-l-2 border-accent pl-3 text-[15px]">
            {result.deepest_affected.join(', ')}. No service {result.deepest_affected.length > 1 ? 'they depend' : 'it depends'}{' '}
            on is affected.
          </p>
        </>
      )}
      <Heading>What happened, in order</Heading>
      {result.timeline.length === 0 && <p className="text-soft">No abnormal telemetry was found.</p>}
      <ol className="space-y-2 border-l border-line pl-4">
        {result.timeline.map((e) => (
          <li key={e.at + e.text} className="relative">
            <span className="absolute top-2 -left-[19px] size-1.5 rounded-full bg-edge" aria-hidden />
            <span className="num block font-mono text-xs text-soft">{time(e.at)}</span>
            <span className="break-words">{e.text}</span>
            <Cite ids={e.evidence_ids} />
          </li>
        ))}
      </ol>
      {result.new_errors.length > 0 && (
        <>
          <Heading>Errors not seen just before</Heading>
          <Cite ids={result.new_errors} />
        </>
      )}
      {result.normal_services.length > 0 && (
        <>
          <Heading>Services that stayed normal</Heading>
          <p>{result.normal_services.join(', ')}</p>
        </>
      )}
      {result.similar_cases.length > 0 && (
        <>
          <Heading>Similar past incidents</Heading>
          <Cite ids={result.similar_cases} />
        </>
      )}
      <Heading>What this report does not do</Heading>
      <p className="text-soft">It shows order and size. It does not name a cause.</p>
    </div>
  )
}

function EvidenceRow({ item, evidence }: { item: EvidenceItem; evidence: Evidence }) {
  const { active, prefix } = useContext(Citation)
  const range = `from=${encodeURIComponent(evidence.window.start)}&to=${encodeURIComponent(evidence.window.end)}`
  return (
    <li
      id={`${prefix}${item.id}`}
      className={clsx('flex gap-3 px-4 py-2.5 text-[13px]', active === item.id && 'flash bg-accent/10 shadow-[inset_2px_0_#4d9eff]')}
    >
      <span className="w-8 shrink-0 font-mono text-xs leading-5 text-accent">{item.id}</span>
      <div className="min-w-0 flex-1">
        {item.kind === 'metric' && (
          <>
            <p>
              {metricName[item.metric]} on <b className="font-medium">{item.service}</b>
              {!item.abnormal && <span className="text-soft"> stayed normal</span>}
            </p>
            <p className="num text-soft">
              {metricValue(item.metric, item.before)} before, <span className={item.abnormal ? 'text-bad' : ''}>{metricValue(item.metric, item.during)}</span> during
              {item.deviation_score != null &&
                (item.deviation_score > 20 ? ', far outside the usual spread' : `, ${item.deviation_score.toFixed(0)}× the usual spread`)}
            </p>
          </>
        )}
        {item.kind === 'log' && (
          <>
            <p className="flex flex-wrap items-center gap-x-2">
              <LevelTag value={item.level} />
              <b className="font-medium">{item.service}</b>
              <span className="num text-soft">
                {item.count}× here, {item.count_in_previous_period}× just before
              </span>
            </p>
            <p className="mt-0.5 font-mono text-xs break-words">{item.example ?? item.template}</p>
            <Link className="text-xs text-accent hover:underline" to={`/telemetry?group=${item.log_group_id}&${range}`}>
              Open these logs
            </Link>
          </>
        )}
        {item.kind === 'deployment' && (
          <p>
            <b className="font-medium">{item.service}</b> deployed {item.version}{' '}
            <span className="text-soft">
              {item.minutes_before_detection >= 0
                ? `${item.minutes_before_detection.toFixed(0)} min before detection`
                : `${(-item.minutes_before_detection).toFixed(0)} min after detection`}
            </span>
          </p>
        )}
        {item.kind === 'dependency' && (
          <p>
            {item.caller} calls {item.callee}
          </p>
        )}
        {item.kind === 'history' && (
          <>
            <p>
              <b className="font-medium">{item.title}</b>{' '}
              <span className="text-soft">
                {dateTime(item.occurred_at)}
                {item.sample && ', sample record'}
              </span>
            </p>
            <p className="mt-0.5">
              <span className="text-soft">Confirmed cause: </span>
              {item.confirmed_cause}
            </p>
            <p>
              <span className="text-soft">Fix: </span>
              {item.resolution}
            </p>
          </>
        )}
      </div>
    </li>
  )
}

/** The claim on the left, the evidence on the right. Choosing a citation opens its source. */
export function InvestigationView({ run, stacked, onOpen }: { run: Run; stacked?: boolean; onOpen?: (item: EvidenceItem, evidence: Evidence) => void }) {
  const [active, setActive] = useState<string | null>(null)
  const prefix = `ev-${run.id}-`
  const open = (id: string) => {
    const item = run.evidence?.items.find((i) => i.id === id)
    if (item && run.evidence) onOpen?.(item, run.evidence)
    setActive(null)
    requestAnimationFrame(() => {
      setActive(id)
      document.getElementById(prefix + id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }
  if (run.status === 'queued' || run.status === 'running') {
    return (
      <div className="p-4">
        <Progress run={run} />
        <p className="mt-3 text-[13px] text-soft" role="status">
          {run.status === 'queued'
            ? 'Waiting a moment, so the evidence shows how the failure spreads.'
            : 'Collecting evidence and checking the answer.'}
        </p>
      </div>
    )
  }
  if (run.status === 'failed' || !run.evidence || !run.mode) {
    return <Empty title="This investigation failed">{run.fallback_reason}</Empty>
  }
  const { evidence } = run
  return (
    <Citation.Provider value={{ active, prefix, open }}>
      <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }} className={clsx('grid', !stacked && 'lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]')}>
        <div className="p-4">
          {run.mode === 'ai' ? (
            <HypothesisView result={run.result} model={run.model} />
          ) : (
            <ReportView result={run.result} reason={run.fallback_reason} />
          )}
        </div>
        <div className={clsx('min-w-0 border-line', stacked ? 'border-t' : 'border-t lg:border-t-0 lg:border-l')}>
          <h3 className="px-4 pt-3 pb-1 text-[13px] font-medium text-soft">
            Evidence from {time(evidence.window.start)} to {time(evidence.window.end)}
            {evidence.items_dropped > 0 && `. ${evidence.items_dropped} less useful items were left out`}
          </h3>
          <ul className={clsx('divide-y divide-line overflow-y-auto', stacked ? '' : 'max-h-[44rem]')} tabIndex={0} aria-label="Evidence">
            {evidence.items.map((item) => (
              <EvidenceRow key={item.id} item={item} evidence={evidence} />
            ))}
          </ul>
        </div>
      </motion.div>
    </Citation.Provider>
  )
}

/** Only the steps the server reports. The sweep says "working", never how much is left. */
export function Progress({ run }: { run: Pick<Run, 'status' | 'mode'> }) {
  const at = { queued: 0, running: 1, completed: 3, failed: 1 }[run.status]
  const steps = ['Queued', 'Evidence and checks', run.mode === 'ai' ? 'AI hypothesis' : 'Report']
  return (
    <ol className="flex gap-1" aria-label="Progress">
      {steps.map((name, i) => (
        <li key={name} className="flex-1" aria-current={i === at ? 'step' : undefined}>
          <span className={clsx('relative block h-0.5 overflow-hidden', i < at ? (run.mode === 'evidence_only' ? 'bg-accent' : 'bg-ai') : 'bg-line')}>
            {i === at && run.status !== 'failed' && <span className="sweep absolute inset-y-0 w-1/4 bg-ai" />}
          </span>
          <span className={clsx('mt-1.5 block text-xs', i <= at ? 'text-ink' : 'text-soft')}>{name}</span>
        </li>
      ))}
    </ol>
  )
}

export function InvestigationById({ id, stacked, onOpen }: { id: string; stacked?: boolean; onOpen?: (item: EvidenceItem, evidence: Evidence) => void }) {
  const run = useProject<Run>('investigations', `investigations/${id}`)
  return <Result query={run}>{(data) => <InvestigationView run={data} stacked={stacked} onOpen={onOpen} />}</Result>
}

export const OutcomeTag = ({ mode, status }: { mode: string | null; status: string }) =>
  status !== 'completed' ? (
    <span className="text-xs text-soft">{status[0].toUpperCase() + status.slice(1)}</span>
  ) : mode === 'ai' ? (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-aitext">
      <Sparkles size={13} aria-hidden />
      AI hypothesis
    </span>
  ) : (
    <Tag tone="soft" icon={FileText}>
      Evidence report
    </Tag>
  )
