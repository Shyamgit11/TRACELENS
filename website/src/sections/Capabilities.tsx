import { databaseError, path, recording } from '../lib/recording'
import { Reveal } from '../components/ui'

export function Capabilities() {
  return (
    <section className="border-t border-line py-24 md:py-32">
      <div className="wrap">
        <h2 className="max-w-[20ch]">Five jobs, one set of evidence</h2>
        <Reveal className="mt-14 grid gap-8 rounded-[10px] border border-line bg-second p-6 md:p-10 lg:grid-cols-2 lg:gap-14">
          <div>
            <h3 className="text-2xl">Root cause investigation that shows its work</h3>
            <p className="mt-4 text-soft">
              The model receives redacted, numbered evidence. It must cite those numbers, and code rejects any answer that cites something that does not exist. What you see is called a hypothesis, because that is what it is.
            </p>
            <p className="mt-4 text-soft">Without an AI provider, you still get an ordered evidence report. It names no cause.</p>
          </div>
          <Checks />
        </Reveal>

        <div className="mt-20 grid gap-x-16 gap-y-20 lg:grid-cols-12">
          <Reveal className="lg:col-span-5">
            <h3 className="text-2xl">Unified telemetry</h3>
            <p className="mt-3 text-soft">Similar errors collapse into one group, so 850 lines read as one fact.</p>
            <div className="mt-6 space-y-2 font-mono text-[13px]">
              {['port 5432 failed (pool 18/20 in use)', 'port 5432 failed (pool 20/20 in use)', 'port 5432 failed (pool 19/20 in use)'].map((line) => (
                <p key={line} className="truncate text-edge">
                  {line}
                </p>
              ))}
              <p className="border-t border-line pt-3">
                port <span className="text-link">&lt;n&gt;</span> failed (pool <span className="text-link">&lt;n&gt;/&lt;n&gt;</span> in use)
                <span className="mt-1 block text-soft">{databaseError?.count} times in this incident, {databaseError?.count_in_previous_period} just before</span>
              </p>
            </div>
          </Reveal>
          <Reveal className="lg:col-span-7">
            <h3 className="text-2xl">Anomaly detection you can argue with</h3>
            <p className="mt-3 max-w-[38rem] text-soft">One method looks for sudden changes, one for small changes that last, and one for odd combinations. You always see the normal value beside the abnormal one.</p>
            <Band />
          </Reveal>
          <Reveal className="lg:col-span-7">
            <h3 className="text-2xl">Historical incident retrieval</h3>
            <p className="mt-3 max-w-[38rem] text-soft">Only causes that a person confirmed are remembered. A new incident is compared with them by wording, services and metrics.</p>
            <blockquote className="mt-6 border-l-2 border-edge pl-5">
              <p>“Stopped the reporting job, restarted the connection pool, and moved the job to a read replica with its own limit.”</p>
              <footer className="mt-2 text-[15px] text-soft">Resolution from a sample record, retrieved for the recorded failure</footer>
            </blockquote>
          </Reveal>
          <Reveal className="lg:col-span-5">
            <h3 className="text-2xl">Incident management</h3>
            <p className="mt-3 text-soft">Assign, annotate and resolve. Every change is recorded, and two people cannot overwrite each other.</p>
            <ol className="mt-6 flex flex-wrap items-center gap-y-3 text-[15px]">
              {['Open', 'Investigating', 'Resolved', 'Closed'].map((s, i) => (
                <li key={s} className="flex items-center">
                  {i > 0 && <span className="mx-2.5 h-px w-5 bg-edge" aria-hidden="true" />}
                  {s}
                </li>
              ))}
            </ol>
          </Reveal>
        </div>
      </div>
    </section>
  )
}

function Checks() {
  const checks = [
    ['The answer matches the schema', true],
    ['Every cited ID exists in the evidence', true],
    ['Named services belong to this system', true],
    ['Confidence is lowered when evidence is thin', true],
    ['The reasoning is correct', false],
  ] as const
  return (
    <div className="lg:border-l lg:border-line lg:pl-14">
      <p className="text-[15px] text-soft">Checked by code before anyone sees it</p>
      <ul className="mt-4 space-y-3">
        {checks.map(([text, yes]) => (
          <li key={text} className={`flex items-baseline gap-4 ${yes ? '' : 'mt-5 border-t border-line pt-5'}`}>
            <span className={`w-14 shrink-0 text-[15px] ${yes ? 'text-good' : 'text-ai'}`}>{yes ? 'Code' : 'You'}</span>
            {text}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Band() {
  const rows = recording.series.payments
  const median = recording.anomalies.find((a) => a.service === 'payments' && a.metric === 'latency_p95')?.median ?? 0
  const top = Math.max(...rows.map((r) => r[1])) * 1.12
  const x = (t: number) => ((t - rows[0][0]) / (rows[rows.length - 1][0] - rows[0][0])) * 640
  const y = (v: number) => 170 - (v / top) * 160
  return (
    <figure className="mt-6">
      <svg viewBox="0 0 640 178" className="w-full" role="img" aria-label={`p95 latency on payments rises from about ${Math.round(median)} to ${Math.max(...rows.map((r) => r[1]))} milliseconds`}>
        <rect x="0" width="640" y={y(median * 1.6)} height={y(median * 0.6) - y(median * 1.6)} fill="#35d6a0" opacity="0.16" />
        <path d={path(rows, (r) => x(r[0]), (r) => y(r[1]))} fill="none" stroke="#4d9eff" strokeWidth="2.25" strokeLinejoin="round" />
      </svg>
      <figcaption className="mt-2 flex flex-wrap justify-between gap-2 text-[13px] text-soft">
        <span>p95 latency on payments. The green band is roughly its normal range.</span>
        <span>
          {Math.round(median)} ms normal, {Math.max(...rows.map((r) => r[1]))} ms at the peak
        </span>
      </figcaption>
    </figure>
  )
}
