import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { type KeyboardEvent, useRef, useState } from 'react'

const STEPS = [
  { id: 'collect', title: 'Collect', text: 'Services send logs, metrics and heartbeats through the SDK.', alt: 'Live telemetry page full of database connection errors' },
  { id: 'detect', title: 'Detect', text: 'Each minute is compared with that service’s own normal range.', alt: 'Command centre: a 3D map of four services, three of them degraded, above charts of errors and latency' },
  { id: 'open', title: 'Open', text: 'Related anomalies across connected services become one incident.', alt: 'Incident page with the affected services, their measurements and a timeline' },
  { id: 'investigate', title: 'Investigate', text: 'Logs, metrics, deployments and past incidents are gathered in order.', alt: 'Investigator page with lines from statements to evidence to services' },
  { id: 'check', title: 'Check', text: 'Every statement links to the log line or measurement behind it.', alt: 'The original log lines behind one citation' },
]

export function Product() {
  const [at, setAt] = useState(1)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const still = useReducedMotion()
  const step = STEPS[at]
  const move = (event: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    const next = (at + by + STEPS.length) % STEPS.length
    setAt(next)
    tabs.current[next]?.focus()
  }
  return (
    <section id="product" className="border-t border-line bg-second py-20 md:py-28">
      <div className="wrap">
        <h2 className="max-w-[18ch]">Follow one failure through the product</h2>
        <div className="mt-10 grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
          <div role="tablist" aria-label="Product walkthrough" onKeyDown={move} className="flex gap-1 overflow-x-auto max-lg:-mx-5 max-lg:px-5 lg:flex-col lg:gap-0">
            {STEPS.map((s, i) => (
              <button
                key={s.id}
                ref={(el) => {
                  tabs.current[i] = el
                }}
                type="button"
                role="tab"
                id={`tab-${s.id}`}
                aria-selected={i === at}
                aria-controls="walkthrough"
                tabIndex={i === at ? 0 : -1}
                onClick={() => setAt(i)}
                className={`shrink-0 border-line px-3 py-2.5 text-left transition-colors max-lg:border-b-2 lg:border-l-2 lg:py-3.5 lg:pl-5 ${i === at ? 'border-accent! text-ink' : 'text-soft hover:text-ink'}`}
              >
                <span className="block font-display text-lg font-medium">{s.title}</span>
                <span className={`mt-1 hidden text-[15px] leading-snug text-soft ${i === at ? 'lg:block' : ''}`}>{s.text}</span>
              </button>
            ))}
          </div>
          <div role="tabpanel" id="walkthrough" aria-labelledby={`tab-${step.id}`} className="min-w-0">
            <p className="mb-4 text-soft lg:hidden">{step.text}</p>
            <div className="relative aspect-video overflow-hidden rounded-[10px] border border-line bg-page">
              <AnimatePresence initial={false}>
                <motion.img
                  key={step.id}
                  src={`media/${step.id}.webp`}
                  alt={step.alt}
                  width={1920}
                  height={1080}
                  loading="lazy"
                  className="absolute inset-0 size-full object-cover object-left-top"
                  initial={still ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.25 }}
                />
              </AnimatePresence>
            </div>
            <p className="mt-3 text-[13px] text-soft">
              Screenshots of the running application. The telemetry is simulated by the included sample shop.{' '}
              <a href={`media/${step.id}.webp`} className="text-link underline underline-offset-2">
                Open full size
              </a>
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
