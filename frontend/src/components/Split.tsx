import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef } from 'react'
import { useMedia } from '../hooks/useMedia'
import { useStored } from '../hooks/useStored'

/** Three regions. On wide screens the outer two can be resized by dragging or with arrow keys;
 *  on smaller ones they follow each other down the page. */
export function Split({ id, left, centre, right, start = [264, 400] }: { id: string; left: ReactNode; centre: ReactNode; right: ReactNode; start?: [number, number] }) {
  const wide = useMedia('(min-width: 1280px)')
  const [sizes, setSizes] = useStored<[number, number]>(`tracelens.split.${id}`, start)
  const limits = [[200, 420], [300, 640]] as const
  const set = (side: 0 | 1, width: number) => {
    const next: [number, number] = [...sizes]
    next[side] = Math.round(Math.min(limits[side][1], Math.max(limits[side][0], width)))
    setSizes(next)
  }
  if (!wide) {
    return (
      <div className="divide-y divide-line">
        <div>{left}</div>
        <div>{centre}</div>
        <div>{right}</div>
      </div>
    )
  }
  const pane = 'h-full overflow-y-auto'
  return (
    <div className="grid h-full min-h-0 flex-1" style={{ gridTemplateColumns: `${sizes[0]}px 7px minmax(0,1fr) 7px ${sizes[1]}px` }}>
      <div className={pane}>{left}</div>
      <Handle label="Resize the left panel" value={sizes[0]} limits={limits[0]} direction={1} onChange={(w) => set(0, w)} />
      <div className={pane}>{centre}</div>
      <Handle label="Resize the right panel" value={sizes[1]} limits={limits[1]} direction={-1} onChange={(w) => set(1, w)} />
      <div className={pane}>{right}</div>
    </div>
  )
}

function Handle({ label, value, limits, direction, onChange }: { label: string; value: number; limits: readonly [number, number]; direction: 1 | -1; onChange: (width: number) => void }) {
  const from = useRef<{ x: number; width: number } | null>(null)
  const press = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key]
    if (step) {
      e.preventDefault()
      onChange(value + step * direction)
    }
  }
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={limits[0]}
      aria-valuemax={limits[1]}
      className="group flex cursor-col-resize touch-none justify-center"
      onKeyDown={press}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        from.current = { x: e.clientX, width: value }
      }}
      onPointerMove={(e) => from.current && onChange(from.current.width + (e.clientX - from.current.x) * direction)}
      onPointerUp={() => (from.current = null)}
      onPointerCancel={() => (from.current = null)}
    >
      <span className="w-px bg-line transition-colors group-hover:w-[3px] group-hover:bg-accent group-focus:bg-accent" />
    </div>
  )
}
