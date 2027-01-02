import clsx from 'clsx'
import { AlertTriangle, Clock, CornerDownLeft, FileSearch, Orbit, Rows3 } from 'lucide-react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useProject } from '../hooks/useData'
import { RANGES, type RangeKey, useKeep } from '../hooks/useRange'
import { NAV } from '../layouts/AppLayout'
import type { Incident, Service } from '../types'

interface Entry {
  id: string
  label: string
  hint: string
  icon: typeof Clock
  run: () => void
}

/** Every word must appear somewhere, in any order. */
export const matches = (text: string, query: string) =>
  query.toLowerCase().split(/\s+/).every((word) => text.toLowerCase().includes(word))

export function Palette({ onClose, services }: { onClose: () => void; services: Service[] }) {
  const ref = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const navigate = useNavigate()
  const keep = useKeep()
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  const incidents = useProject<Incident[]>('incidents', 'incidents')
  useEffect(() => void ref.current?.showModal(), [])

  const entries = useMemo<Entry[]>(() => {
    const go = (path: string) => () => void navigate(path)
    const all: Entry[] = [
      ...NAV.map((n) => ({ id: n.to, label: n.label, hint: 'Page', icon: n.icon, run: go(keep(n.to)) })),
      ...services.map((s) => ({ id: s.id, label: s.name, hint: `Service, ${s.status}`, icon: Orbit, run: go(keep('/infrastructure', { service: s.id })) })),
      ...(incidents.data ?? []).map((i) => ({ id: i.id, label: `#${i.number} ${i.title}`, hint: `Incident, ${i.status}`, icon: AlertTriangle, run: go(keep(`/incidents/${i.id}`)) })),
      ...services.map((s) => ({ id: `logs-${s.id}`, label: `Logs of ${s.name}`, hint: 'Telemetry', icon: Rows3, run: go(keep('/telemetry', { service: s.id })) })),
      ...(Object.keys(RANGES) as RangeKey[]).map((r) => ({ id: `r-${r}`, label: `Show the last ${r}`, hint: 'Time range', icon: Clock, run: () => void navigate({ search: `?range=${r}` }) })),
    ]
    const q = text.trim()
    if (!q) return all.slice(0, NAV.length + 6)
    return [
      ...all.filter((e) => matches(`${e.label} ${e.hint}`, q)).slice(0, 12),
      { id: 'search', label: `Search logs for “${q}”`, hint: 'Telemetry', icon: FileSearch, run: go(keep('/telemetry', { q })) },
    ]
  }, [text, services, incidents.data, navigate, keep])
  useEffect(() => void list.current?.children[at]?.scrollIntoView({ block: 'nearest' }), [at])

  const choose = (e: Entry | undefined) => {
    if (!e) return
    onClose()
    e.run()
  }
  const press = (e: KeyboardEvent) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (move) {
      e.preventDefault()
      setAt((i) => (i + move + entries.length) % entries.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(entries[at])
    }
  }
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label="Search and commands" className="mx-auto mt-[12vh] mb-auto w-[min(38rem,calc(100vw-1.5rem))] border border-line bg-side p-0 text-ink shadow-2xl shadow-black backdrop:bg-black/60">
      <input
        // biome-ignore lint: the dialog exists for this field
        autoFocus
        role="combobox"
        aria-expanded
        aria-controls="palette"
        aria-activedescendant={entries[at] ? `p-${at}` : undefined}
        aria-label="Search"
        placeholder="Service, incident, page or log text"
        className="h-12 w-full border-b border-line bg-transparent px-4 text-[15px] outline-none placeholder:text-soft"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setAt(0)
        }}
        onKeyDown={press}
      />
      <ul ref={list} id="palette" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto py-1">
        {entries.map((e, i) => (
          <li key={e.id} id={`p-${i}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={() => choose(e)} className={clsx('flex h-10 cursor-pointer items-center gap-3 px-4', i === at && 'bg-raised')}>
            <e.icon size={15} className={i === at ? 'text-live' : 'text-soft'} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{e.label}</span>
            <span className="text-xs text-soft">{e.hint}</span>
            {i === at && <CornerDownLeft size={13} className="text-soft" aria-hidden />}
          </li>
        ))}
      </ul>
    </dialog>
  )
}
