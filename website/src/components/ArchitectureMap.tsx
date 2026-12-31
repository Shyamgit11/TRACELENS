import { useState } from 'react'

const PARTS = [
  { id: 'sdk', name: 'Python SDK', at: [0, 0], job: 'Collects logs, request metrics, resource usage and heartbeats inside your service, and sends them from a background thread.', why: 'A slow or missing TraceLens server never blocks a request. The cost: when the queue is full, the oldest logs are dropped, and counted.' },
  { id: 'web', name: 'Web interface', at: [2, 0], job: 'Shows live health, logs, incidents and investigations.', why: 'The WebSocket only says what changed. Data is fetched over REST, so access rules live in one place, at the cost of one extra request per update.' },
  { id: 'api', name: 'FastAPI application', at: [1, 1], job: 'Validates, redacts and stores telemetry, and answers every query. Routes call services, and services call repositories.', why: 'One deployable backend is easier to run and explain than several. Its modules can be separated later.' },
  { id: 'db', name: 'PostgreSQL and pgvector', at: [0, 2], job: 'Holds telemetry in daily partitions, incidents, accounts and incident embeddings.', why: 'One database to run and back up. It will not match a dedicated time-series store at high volume.' },
  { id: 'redis', name: 'Redis', at: [2, 2], job: 'Carries jobs, live notices and rate limits.', why: 'Nothing in it is a source of truth, so it can be lost and rebuilt.' },
  { id: 'detector', name: 'Detector', at: [0, 3], job: 'Compares each service’s last minute with its baseline every 15 seconds, and opens incidents.', why: 'It waits for more than a minute of abnormal data. Detection is slower, and false incidents fell from about 26 to 1 per service per day in the synthetic evaluation.' },
  { id: 'investigator', name: 'Investigator', at: [2, 3], job: 'Builds numbered evidence, asks the model, and checks every citation.', why: 'It runs in a worker, so a slow provider never slows the application.' },
  { id: 'model', name: 'AI provider', at: [2, 4], job: 'Receives redacted evidence and returns a structured hypothesis.', why: 'Optional and replaceable. This is the only call that leaves the system.' },
] as const

const LINKS: [string, string][] = [['sdk', 'api'], ['web', 'api'], ['api', 'db'], ['api', 'redis'], ['db', 'detector'], ['redis', 'investigator'], ['investigator', 'model']]
const X = [0, 270, 540]
const BW = 220
const BH = 62
const place = (at: readonly [number, number]) => ({ x: X[at[0]], y: at[1] * 104 })

export function ArchitectureMap() {
  const [chosen, setChosen] = useState<string>('detector')
  const part = PARTS.find((p) => p.id === chosen) ?? PARTS[0]
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-16">
      <div className="relative hidden md:block" style={{ aspectRatio: '760 / 480' }}>
        <svg viewBox="0 0 760 480" className="absolute inset-0 size-full" aria-hidden="true">
          {LINKS.map(([a, b]) => {
            const from = place(PARTS.find((p) => p.id === a)?.at ?? [0, 0])
            const to = place(PARTS.find((p) => p.id === b)?.at ?? [0, 0])
            const on = a === chosen || b === chosen
            const y1 = from.y + BH
            const mid = (y1 + to.y) / 2
            return (
              <path
                key={a + b}
                d={`M${from.x + BW / 2} ${y1}C${from.x + BW / 2} ${mid} ${to.x + BW / 2} ${mid} ${to.x + BW / 2} ${to.y}`}
                fill="none"
                stroke={on ? '#537bff' : '#3a4459'}
                strokeWidth={on ? 2.25 : 1.5}
                className="transition-[stroke] duration-200"
              />
            )
          })}
        </svg>
        {PARTS.map((p) => {
          const { x, y } = place(p.at)
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === chosen}
              onClick={() => setChosen(p.id)}
              className={`absolute rounded-md border px-2 text-[clamp(0.8rem,1.1vw,0.95rem)] transition-colors duration-200 ${p.id === chosen ? 'border-accent bg-panel' : p.id === 'model' ? 'border-dashed border-edge bg-page hover:border-ink' : 'border-line bg-second hover:border-edge'}`}
              style={{ left: `${(x / 760) * 100}%`, top: `${(y / 480) * 100}%`, width: `${(BW / 760) * 100}%`, height: `${(BH / 480) * 100}%` }}
            >
              {p.name}
            </button>
          )
        })}
      </div>
      <div className="hidden self-center md:block" aria-live="polite">
        <Detail part={part} />
      </div>
      <div className="divide-y divide-line border-y border-line md:hidden">
        {PARTS.map((p) => (
          <details key={p.id} name="architecture" className="group">
            <summary className="flex min-h-13 items-center justify-between py-3 text-lg">
              {p.name}
              <span className="text-soft transition-transform group-open:rotate-45" aria-hidden="true">+</span>
            </summary>
            <div className="pb-6"><Detail part={p} plain /></div>
          </details>
        ))}
      </div>
    </div>
  )
}

function Detail({ part, plain }: { part: (typeof PARTS)[number]; plain?: boolean }) {
  return (
    <>
      {!plain && <h3 className="text-2xl">{part.name}</h3>}
      <p className={plain ? '' : 'mt-3 text-lg'}>{part.job}</p>
      <p className="mt-4 text-[15px] text-soft">Trade-off</p>
      <p className="text-soft">{part.why}</p>
    </>
  )
}
