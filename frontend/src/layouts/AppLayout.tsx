import clsx from 'clsx'
import { Activity, AlertTriangle, AudioWaveform, BookMarked, ChevronsLeft, ChevronsRight, Gauge, LogOut, Menu, Orbit, ScanSearch, Search, Settings, TowerControl, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Suspense, useEffect, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router'
import { Logo } from '../components/Logo'
import { Palette } from '../components/Palette'
import { Button, Loading, Select } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useProject } from '../hooks/useData'
import { LiveContext, type LiveState, useLive } from '../hooks/useLive'
import { RANGES, type RangeKey, useKeep, useRange } from '../hooks/useRange'
import { useStored } from '../hooks/useStored'
import type { Incident, Pipeline, Service } from '../types'
import { ago, dateTime, time } from '../utils/format'

export const NAV = [
  { to: '/', label: 'Command centre', icon: TowerControl, end: true },
  { to: '/infrastructure', label: 'Infrastructure', icon: Orbit },
  { to: '/telemetry', label: 'Live telemetry', icon: AudioWaveform },
  { to: '/incidents', label: 'Incidents', icon: AlertTriangle },
  { to: '/investigator', label: 'AI investigator', icon: ScanSearch },
  { to: '/performance', label: 'Performance', icon: Gauge },
  { to: '/history', label: 'Historical intelligence', icon: BookMarked },
  { to: '/settings', label: 'Settings', icon: Settings },
]
/** Pages whose content depends on the time range. */
const RANGED = ['/', '/infrastructure', '/telemetry', '/performance']

export function AppLayout() {
  const { me, loading, unreachable, project } = useAuth()
  const location = useLocation()
  if (loading) {
    return (
      <div className="mx-auto max-w-md p-12">
        <Loading />
      </div>
    )
  }
  if (!me) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search, unreachable }} />
  }
  if (!project) {
    return <p className="p-12 text-center text-soft">You are not a member of any project. Ask an admin to add you.</p>
  }
  // A new key per project drops everything that belonged to the previous one.
  return <Shell key={project.id} />
}

function Shell() {
  const { me, project, selectProject, leave } = useAuth()
  const range = useRange()
  const keep = useKeep()
  const live = useLive()
  const [open, setOpen] = useState(false)
  const [wide, setWide] = useStored('tracelens.nav', false)
  const [finding, setFinding] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setFinding((f) => !f)
      }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])

  const services = useProject<Service[]>('metrics', 'services')
  const active = useProject<Incident[]>('incidents', 'incidents', { status: ['open', 'investigating'] }, { every: 30_000 })
  const pipeline = useProject<Pipeline>('pipeline', 'pipeline', {}, { every: 30_000 })
  const environments = [...new Set(services.data?.map((s) => s.environment))].sort()

  return (
    <LiveContext value={live}>
      <div className="flex min-h-dvh flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-accent focus:px-3 focus:py-1.5 focus:text-page">
          Skip to content
        </a>
        <header className="sticky top-0 z-30 flex h-(--header) items-center gap-2 border-b border-line bg-side px-3">
          <Button tone="quiet" className="px-1.5 lg:hidden" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X size={18} /> : <Menu size={18} />}
          </Button>
          <span className="mr-2 hidden sm:block">
            <Logo />
          </span>
          <Select className="w-auto max-w-32 sm:max-w-44" aria-label="Project" value={project?.id} onChange={(e) => selectProject(e.target.value)}>
            {me?.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select className="hidden w-auto max-w-40 md:block" aria-label="Environment" value={range.environment ?? ''} onChange={(e) => range.setEnvironment(e.target.value || null)}>
            <option value="">All environments</option>
            {environments.map((e) => (
              <option key={e}>{e}</option>
            ))}
          </Select>
          <button type="button" onClick={() => setFinding(true)} aria-label="Search and commands" className="mx-auto flex h-8 w-8 items-center justify-center gap-2 border border-line bg-page text-[13px] text-soft transition-colors hover:border-edge hover:text-ink md:w-full md:max-w-xs md:justify-start md:px-2.5">
            <Search size={14} aria-hidden />
            <span className="hidden flex-1 text-left md:block">Search or run a command</span>
            <kbd className="hidden font-mono text-[11px] md:block">{/Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
          <LiveIndicator state={live} />
          {RANGED.includes(pathname) &&
            (range.fixed ? (
              <span className="num inline-flex h-8 items-center gap-2 border border-accent/60 pl-2.5 text-[13px]">
                <span className="hidden xl:inline">
                  {dateTime(range.fixed.from)} to {time(range.fixed.to)}
                </span>
                <span className="xl:hidden">Custom</span>
                <button type="button" className="grid h-full w-8 place-items-center text-soft hover:text-ink" aria-label="Clear the selected range" onClick={() => range.setPreset('30m')}>
                  <X size={14} />
                </button>
              </span>
            ) : (
              <Select className="w-auto" aria-label="Time range" value={range.preset} onChange={(e) => range.setPreset(e.target.value as RangeKey)}>
                {Object.keys(RANGES).map((r) => (
                  <option key={r} value={r}>
                    Last {r}
                  </option>
                ))}
              </Select>
            ))}
          <div className="hidden items-center gap-1 border-l border-line pl-3 sm:flex">
            <div className="max-w-28 text-[13px] leading-tight">
              <p className="truncate font-medium">{me?.user.name}</p>
              <p className="text-[11px] text-soft">{project && project.role[0].toUpperCase() + project.role.slice(1)}</p>
            </div>
            <Button tone="quiet" className="px-2" aria-label="Sign out" title="Sign out" onClick={() => void leave()}>
              <LogOut size={15} />
            </Button>
          </div>
        </header>

        <div className="flex flex-1">
          {open && <button type="button" aria-label="Close menu" className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={() => setOpen(false)} />}
          <aside
            className={clsx(
              'fixed top-(--header) bottom-0 left-0 z-40 flex flex-col border-r border-line bg-side transition-[transform,width] duration-200 lg:sticky lg:h-[calc(100dvh-var(--header))] lg:translate-x-0',
              open ? 'translate-x-0' : 'invisible -translate-x-full lg:visible',
              wide ? 'w-56' : 'w-56 lg:w-14',
            )}
          >
            <nav aria-label="Main" className="flex-1 overflow-y-auto py-2">
              {NAV.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={keep(to)}
                  end={end}
                  title={wide ? undefined : label}
                  className={({ isActive }) =>
                    clsx(
                      'relative flex h-10 items-center gap-3 pr-2 pl-[19px] text-[13px] transition-colors',
                      isActive ? 'bg-raised text-ink shadow-[inset_2px_0_#55e5ff]' : 'text-soft hover:bg-raised/60 hover:text-ink',
                    )
                  }
                >
                  <Icon size={17} strokeWidth={1.6} className="shrink-0" aria-hidden />
                  <span className={clsx('truncate', !wide && 'lg:sr-only')}>{label}</span>
                  {to === '/incidents' && Boolean(active.data?.length) && (
                    <span className={clsx('num grid h-4 min-w-4 place-items-center bg-bad px-1 font-mono text-[10px] font-medium text-page', wide ? 'ml-auto' : 'ml-auto lg:absolute lg:top-1 lg:right-1.5')}>
                      {active.data?.length}
                      <span className="sr-only"> active</span>
                    </span>
                  )}
                </NavLink>
              ))}
            </nav>
            <button type="button" aria-label={wide ? 'Collapse menu' : 'Expand menu'} aria-expanded={wide} onClick={() => setWide(!wide)} className="hidden h-10 items-center border-t border-line pl-[19px] text-soft hover:text-ink lg:flex">
              {wide ? <ChevronsLeft size={17} strokeWidth={1.6} /> : <ChevronsRight size={17} strokeWidth={1.6} />}
            </button>
            <Button tone="quiet" className="m-2 sm:hidden" onClick={() => void leave()}>
              <LogOut size={15} /> Sign out
            </Button>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            {pipeline.data && pipeline.data.detection !== 'running' && (
              <p role="status" className="border-b border-warn/40 bg-warn/10 px-4 py-1.5 text-[13px] text-warn">
                {pipeline.data.detection === 'late'
                  ? `Detection last ran ${ago(pipeline.data.last_detection_at)}. New problems may be missing, and "healthy" may be out of date.`
                  : 'Detection has not run yet. Check that the worker and beat processes are started.'}
              </p>
            )}
            <main id="main" className="flex min-h-0 flex-1 flex-col">
              <Suspense fallback={<div className="p-6"><Loading /></div>}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div key={pathname.split('/')[1]} className="flex min-h-0 flex-1 flex-col" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}>
                    <Outlet />
                  </motion.div>
                </AnimatePresence>
              </Suspense>
            </main>
          </div>
        </div>
        {finding && <Palette onClose={() => setFinding(false)} services={services.data ?? []} />}
      </div>
    </LiveContext>
  )
}

function LiveIndicator({ state }: { state: LiveState }) {
  return (
    <span role="status" className={clsx('inline-flex shrink-0 items-center gap-1.5 px-1 font-mono text-[11px] tracking-wide uppercase', state === 'paused' ? 'text-warn' : state === 'live' ? 'text-live' : 'text-soft')}>
      <Activity size={13} aria-hidden />
      <span className="hidden sm:inline">{state === 'live' ? 'Live' : state === 'paused' ? 'Reconnecting' : 'Connecting'}</span>
    </span>
  )
}
