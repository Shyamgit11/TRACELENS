import { motion, type MotionValue, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { useRef } from 'react'

const PIECES = [
  { from: [-70, -18, -4], time: '16:28:10', where: 'Logs', what: 'Database connection failed: connection refused' },
  { from: [110, -8, 3], time: '16:28:20', where: 'Metrics', what: 'Error rate on payments, 0% to 72%' },
  { from: [-30, 12, -2.5], time: '16:28:20', where: 'Topology', what: 'Orders calls payments, gateway calls orders' },
  { from: [90, 26, 4], time: '19 Dec', where: 'Past incident', what: 'Same error. The connection limit had been reached.' },
] as const

export function Problem() {
  const ref = useRef<HTMLDivElement>(null)
  const still = useReducedMotion()
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.9', 'start 0.35'] })
  return (
    <section className="overflow-hidden py-24 md:py-40">
      <div className="wrap grid gap-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-center lg:gap-20">
        <div>
          <h2>The evidence is all there. It is just in four places.</h2>
          <p className="mt-6 max-w-[34rem] text-lg text-soft">
            When a service degrades, someone has to line up logs, metrics, dependencies and memory before they can form a theory. TraceLens does the lining up. You keep the judgement.
          </p>
        </div>
        <div ref={ref} className="relative border-l border-edge/50 pl-6 md:pl-8">
          {PIECES.map((p) => (
            <Piece key={p.where} piece={p} progress={scrollYProgress} still={Boolean(still)} />
          ))}
        </div>
      </div>
    </section>
  )
}

function Piece({ piece, progress, still }: { piece: (typeof PIECES)[number]; progress: MotionValue<number>; still: boolean }) {
  const [dx, dy, turn] = piece.from
  const x = useTransform(progress, [0, 1], [dx * 0.5, 0])
  const y = useTransform(progress, [0, 1], [dy, 0])
  const rotate = useTransform(progress, [0, 1], [turn, 0])
  return (
    <motion.div style={still ? undefined : { x, y, rotate }} className="relative py-4">
      <span className="absolute top-6.5 -left-[29px] size-2.5 rounded-full bg-edge md:-left-[37px]" aria-hidden="true" />
      <p className="font-mono text-[13px] text-soft">
        <span className="mr-4 inline-block min-w-16">{piece.time}</span>
        {piece.where}
      </p>
      <p className="mt-1 text-lg">{piece.what}</p>
    </motion.div>
  )
}
