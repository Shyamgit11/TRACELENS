import { ArchitectureMap } from '../components/ArchitectureMap'
import { CopyButton, GitHubMark, primary, Reveal, secondary } from '../components/ui'
import { site } from '../lib/site'

export function Architecture() {
  return (
    <section className="py-24 md:py-32">
      <div className="wrap">
        <h2 className="max-w-[22ch]">Small enough to read, real enough to run</h2>
        <p className="mt-5 mb-14 max-w-[38rem] text-lg text-soft">
          Choose a part to see its job and what that choice costs.{' '}
          <a href="architecture.html" className="text-link underline underline-offset-4">Read the full architecture</a>
        </p>
        <ArchitectureMap />
      </div>
    </section>
  )
}

const STACK = [
  ['FastAPI, Pydantic', 'Typed requests, and a schema the web client is generated from'],
  ['PostgreSQL, pgvector', 'Telemetry, incidents and embeddings in one place'],
  ['Redis, Celery', 'Scheduled detection and slow work outside the request'],
  ['scikit-learn, NumPy', 'Median-based statistics, moving averages and Isolation Forest'],
  ['React, Three.js', 'A live 3D map of your services, and a 2D one with the same data'],
  ['OpenTelemetry, Prometheus', 'TraceLens can be observed too'],
  ['Docker Compose', 'The whole system from one command'],
]

export function Stack() {
  return (
    <section className="border-t border-line py-20 md:py-28">
      <div className="wrap grid gap-10 lg:grid-cols-[1fr_2fr]">
        <h2 className="text-[clamp(1.6rem,1.2rem+1.4vw,2.1rem)]!">Built with tools you may already know</h2>
        <dl className="divide-y divide-line border-y border-line">
          {STACK.map(([name, why]) => (
            <div key={name} className="grid gap-x-8 gap-y-1 py-4 sm:grid-cols-[16rem_1fr]">
              <dt className="font-medium">{name}</dt>
              <dd className="text-soft">{why}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

const CODE = `from fastapi import FastAPI
from tracelens_sdk import TraceLens

app = FastAPI()
lens = TraceLens(
    endpoint="http://localhost:8080",
    api_key=os.environ["TRACELENS_API_KEY"],
    service="payments",
    depends_on=["bank-gateway"],
)
lens.instrument(app)     # request metrics
lens.capture_logging()   # standard Python logging`

/** Enough highlighting for one Python sample, without a library. */
function highlight(code: string) {
  return code.split(/("[^"]*"|#.*|\b(?:from|import)\b)/).map((part, i) =>
    part.startsWith('"') ? <span key={i} className="text-good">{part}</span>
    : part.startsWith('#') ? <span key={i} className="text-soft">{part}</span>
    : part === 'from' || part === 'import' ? <span key={i} className="text-link">{part}</span>
    : part,
  )
}

export function Integration() {
  return (
    <section className="border-t border-line bg-second py-24 md:py-32">
      <div className="wrap grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:gap-16">
        <div>
          <h2>Connect a service in one file</h2>
          <p className="mt-5 text-lg text-soft">Create a key in Settings, add these lines to a FastAPI application, and its first data appears within 15 seconds.</p>
          <p className="mt-4 text-soft">Using something else? The ingestion API is plain JSON over HTTP.</p>
        </div>
        <div className="min-w-0 overflow-hidden rounded-[10px] border border-line bg-page">
          <div className="flex items-center justify-between border-b border-line py-1 pr-2 pl-5 font-mono text-[13px] text-soft">
            main.py
            <CopyButton text={`import os\n\n${CODE}`} />
          </div>
          <pre className="overflow-x-auto p-5 font-mono text-[13px] leading-7 md:text-sm md:leading-7" tabIndex={0}>
            <code>{highlight(CODE)}</code>
          </pre>
        </div>
      </div>
    </section>
  )
}

export function OpenSource() {
  return (
    <section className="py-28 md:py-44">
      <div className="wrap">
        <p className="max-w-[24ch] font-display text-[clamp(2rem,1.2rem+3.6vw,4rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance">
          A tool that explains failures should be open to being questioned.
        </p>
        <p className="mt-8 max-w-[38rem] text-lg text-soft">So the prompts, the thresholds, the evaluation and its bad results are all in the repository. The MIT licence lets you use and change every part.</p>
      </div>
    </section>
  )
}

const ISSUES = [
  ['Add keyboard navigation to the log table', 'Frontend'],
  ['Add disk usage as a resource metric', 'SDK and API'],
  ['Add log grouping rules for hostnames', 'Backend'],
  ['Return remaining quota in rate-limit headers', 'API'],
  ['Write a guide to running with a local model', 'Documentation'],
]

export function Contribute() {
  return (
    <section className="border-t border-line py-20 md:py-28">
      <div className="wrap grid gap-12 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-20">
        <div className="min-w-0">
          <h2 className="text-[clamp(1.75rem,1.3rem+1.8vw,2.5rem)]!">Good places to start</h2>
          <ul className="mt-8 divide-y divide-line border-y border-line">
            {ISSUES.map(([title, area]) => (
              <li key={title} className="flex flex-wrap items-baseline justify-between gap-x-6 py-3.5">
                {title}
                <span className="text-[15px] text-soft">{area}</span>
              </li>
            ))}
          </ul>
        </div>
        <Reveal className="min-w-0 self-end">
          <p className="mb-3 text-soft">Run it with the sample shop:</p>
          <div className="flex items-center justify-between gap-2 rounded-[10px] border border-line bg-second py-2 pr-2 pl-4">
            <code className="min-w-0 overflow-x-auto font-mono text-[13px] whitespace-nowrap">docker compose --profile demo up --build</code>
            <CopyButton text="scripts/setup-env.sh && docker compose --profile demo up --build" />
          </div>
          <p className="mt-6 flex flex-wrap gap-3">
            <a href={`${site.repo}/issues`} className={secondary}>See open issues</a>
          </p>
        </Reveal>
      </div>
    </section>
  )
}

const QUESTIONS = [
  ['Does it find the root cause?', 'It proposes a probable cause with the evidence behind it. You confirm or reject it. If the evidence is too thin, it says so.'],
  ['Do I need an AI provider?', 'No. Ingestion, dashboards, detection and incidents work without one, and every incident still gets an ordered evidence report. You can also point it at a local model.'],
  ['What leaves my server?', 'Nothing, unless you configure an external AI provider. In that case, redacted evidence for one incident is sent when an investigation runs. Redaction uses patterns and cannot recognise every secret.'],
  ['Is it ready for production?', 'Not yet. This is an early release, tested with a simulated shop and not with real production traffic. The documentation lists the known limits.'],
  ['Does it support OpenTelemetry?', 'TraceLens reports on itself with OpenTelemetry. Accepting OpenTelemetry data from your services is planned and not built.'],
]

export function Questions() {
  return (
    <section className="border-t border-line py-20 md:py-28">
      <div className="wrap grid gap-10 lg:grid-cols-[1fr_2fr]">
        <h2 className="text-[clamp(1.6rem,1.2rem+1.4vw,2.1rem)]!">Frequently asked questions</h2>
        <div className="divide-y divide-line border-y border-line">
          {QUESTIONS.map(([q, a]) => (
            <details key={q} className="group">
              <summary className="flex min-h-14 items-center justify-between gap-6 py-4 text-lg">
                {q}
                <span className="text-2xl leading-none text-soft transition-transform duration-150 group-open:rotate-45" aria-hidden="true">+</span>
              </summary>
              <p className="max-w-[42rem] pb-6 text-soft">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}

export function FinalCall() {
  return (
    <section className="relative overflow-hidden border-t border-line pt-24 pb-28 md:pt-36 md:pb-40">
      <div className="wrap flex flex-wrap items-end justify-between gap-8">
        <h2 className="max-w-[16ch] text-[clamp(2.2rem,1.4rem+3.4vw,3.75rem)]!">Break the sample shop. See what it finds.</h2>
        <a href={site.repo} className={primary}>
          <GitHubMark />
          Explore GitHub
        </a>
      </div>
      <svg viewBox="0 0 1200 60" preserveAspectRatio="none" className="absolute inset-x-0 bottom-10 h-14 w-full" aria-hidden="true">
        <path d="M0 30H150L162 6L176 54L188 18L198 40L208 28L216 30H1200" fill="none" stroke="#4d9eff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </section>
  )
}
