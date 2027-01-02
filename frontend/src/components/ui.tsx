import clsx from 'clsx'
import { AlertTriangle, Ban, Check, CircleAlert, CircleDashed, CircleDot, Info, Search, X } from 'lucide-react'
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  useEffect,
  useRef,
} from 'react'
import { ApiError } from '../services/api'
import type { Level, Severity, Status } from '../types'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'plain' | 'quiet' | 'danger' }

export function Button({ tone = 'plain', className, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={clsx(
        'inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors disabled:opacity-50',
        tone === 'primary' && 'bg-accent text-page enabled:hover:bg-[#7ab7ff]',
        tone === 'plain' && 'border border-line bg-raised enabled:hover:border-edge',
        tone === 'quiet' && 'text-soft enabled:hover:bg-raised enabled:hover:text-ink',
        tone === 'danger' && 'border border-bad/40 text-bad enabled:hover:bg-bad/10',
        className,
      )}
      {...props}
    />
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-[13px]">
      <span className="mb-1 block font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-soft">{hint}</span>}
    </label>
  )
}

const control = 'h-8 rounded-md border border-edge/70 bg-page px-2.5 text-[13px] placeholder:text-soft'
export const Input = ({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) => (
  <input className={clsx(control, 'w-full', className)} {...props} />
)
export const Select = ({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select className={clsx(control, className ?? 'w-full')} {...props} />
)
export function SearchInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className={clsx('relative block', className)}>
      <Search size={14} className="pointer-events-none absolute top-2.25 left-2.5 text-soft" aria-hidden />
      <Input type="search" className="pl-8" {...props} />
    </span>
  )
}

export function Panel({
  title,
  aside,
  children,
  className,
  flush,
}: {
  title?: ReactNode
  aside?: ReactNode
  children: ReactNode
  className?: string
  flush?: boolean
}) {
  return (
    <section className={clsx('min-w-0 border border-line bg-side', className)}>
      {title && (
        <header className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-1.5">
          <h2 className="text-sm font-medium">{title}</h2>
          {aside && <div className="flex items-center gap-2 text-xs text-soft">{aside}</div>}
        </header>
      )}
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  )
}

export const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto w-full max-w-[1680px] p-4 lg:p-6">{children}</div>

/** A region of a workspace: a label, then content, separated from the next by a hairline. */
export function Region({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={clsx('border-b border-line last:border-b-0', className)}>
      <header className="flex min-h-9 items-center justify-between gap-2 px-4 pt-2.5 pb-1">
        <h2 className="text-[13px] font-medium">{title}</h2>
        {aside && <div className="text-xs text-soft">{aside}</div>}
      </header>
      {children}
    </section>
  )
}

export function PageHeader({ title, note, actions }: { title: ReactNode; note?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl leading-tight font-medium tracking-[-0.015em]">{title}</h1>
        {note && <p className="mt-1 max-w-2xl text-[13px] text-soft">{note}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** Colour is never the only signal: every state has an icon and a word. */
const tones = {
  bad: 'text-bad',
  warn: 'text-warn',
  good: 'text-good',
  soft: 'text-soft',
  accent: 'text-accent',
  live: 'text-live',
}
export function Tag({ tone, icon: Icon, children }: { tone: keyof typeof tones; icon: typeof Check; children: ReactNode }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap', tones[tone])}>
      <Icon size={13} aria-hidden />
      {children}
    </span>
  )
}

export const HealthTag = ({ value }: { value: 'healthy' | 'degraded' | 'down' | 'unknown' }) =>
  ({
    healthy: (
      <Tag tone="good" icon={Check}>
        Healthy
      </Tag>
    ),
    degraded: (
      <Tag tone="warn" icon={AlertTriangle}>
        Degraded
      </Tag>
    ),
    down: (
      <Tag tone="bad" icon={Ban}>
        Down
      </Tag>
    ),
    unknown: (
      <Tag tone="soft" icon={CircleDashed}>
        No heartbeat yet
      </Tag>
    ),
  })[value]

export const SeverityTag = ({ value }: { value: Severity }) => (
  <Tag
    tone={value === 'critical' || value === 'high' ? 'bad' : value === 'medium' ? 'warn' : 'soft'}
    icon={value === 'critical' ? CircleAlert : value === 'low' ? Info : AlertTriangle}
  >
    {value[0].toUpperCase() + value.slice(1)}
  </Tag>
)

export const StatusTag = ({ value }: { value: Status }) => (
  <Tag
    tone={value === 'open' ? 'bad' : value === 'investigating' ? 'accent' : value === 'resolved' ? 'good' : 'soft'}
    icon={value === 'open' ? CircleDot : value === 'investigating' ? Search : Check}
  >
    {value[0].toUpperCase() + value.slice(1)}
  </Tag>
)

export const LevelTag = ({ value }: { value: Level | string }) => (
  <span
    className={clsx(
      'font-mono text-xs',
      value === 'ERROR' || value === 'CRITICAL' ? 'text-bad' : value === 'WARNING' ? 'text-warn' : 'text-soft',
    )}
  >
    {value}
  </span>
)

export const SimulatedTag = () => (
  <span
    className="inline-block rounded-sm border border-dashed border-edge px-1.5 text-[11px] whitespace-nowrap text-soft"
    title="Produced by a simulator, not by a production system"
  >
    Simulated
  </span>
)

export function Loading({ lines = 4 }: { lines?: number }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-2.5 p-1">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="h-3.5 animate-pulse rounded bg-raised" style={{ width: `${92 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-[13px] text-soft">{children}</div>}
    </div>
  )
}

export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  const id = error instanceof ApiError ? error.requestId : undefined
  return (
    <div role="alert" className="px-4 py-6 text-center">
      <p className="text-bad">{error instanceof Error ? error.message : 'Something went wrong'}</p>
      {id && <p className="mt-1 font-mono text-xs text-soft">Request {id}</p>}
      {retry && (
        <Button className="mt-3" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  )
}

/** Loading, error, empty and content, handled the same way in every panel. */
export function Result<T>({
  query,
  empty,
  isEmpty = (data) => Array.isArray(data) && data.length === 0,
  lines,
  children,
}: {
  query: { data: T | undefined; error: unknown; isPending: boolean; refetch: () => unknown }
  empty?: ReactNode
  isEmpty?: (data: T) => boolean
  lines?: number
  children: (data: T) => ReactNode
}) {
  if (query.data === undefined) {
    if (query.error) return <Failure error={query.error} retry={() => void query.refetch()} />
    return (
      <div className="p-4">
        <Loading lines={lines} />
      </div>
    )
  }
  if (empty && isEmpty(query.data)) return empty
  return (
    <>
      {Boolean(query.error) && (
        <p role="alert" className="border-b border-line px-4 py-1.5 text-xs text-warn">
          Could not refresh. Showing the last data received.
        </p>
      )}
      {children(query.data)}
    </>
  )
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] border border-line bg-side p-0 text-ink backdrop:bg-black/65"
    >
      <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="font-medium">{title}</h2>
        <Button tone="quiet" className="px-1.5" aria-label="Close" onClick={onClose}>
          <X size={16} />
        </Button>
      </header>
      <div className="p-4">{children}</div>
    </dialog>
  )
}

export const FormError = ({ error }: { error: unknown }) =>
  error ? (
    <p role="alert" className="text-[13px] text-bad">
      {error instanceof Error ? error.message : 'Something went wrong'}
    </p>
  ) : null

export const th = 'relative px-3 py-2 text-left text-xs font-medium text-soft whitespace-nowrap'
export const td = 'px-3 py-2 align-top'
