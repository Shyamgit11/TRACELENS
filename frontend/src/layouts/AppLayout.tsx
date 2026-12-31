import clsx from 'clsx'
import { Activity, AlertTriangle, Gauge, LayoutDashboard, LogOut, Menu, ScrollText, Search, Settings, Share2, X } from 'lucide-react'
import { Suspense, useEffect, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router'
import { Logo } from '../components/Logo'
import { Button, Loading, Select } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useProject } from '../hooks/useData'
import { type LiveState, useLive } from '../hooks/useLive'
import { RANGES, type RangeKey, useKeep, useRange } from '../hooks/useRange'
import type { Incident, Service } from '../types'
import { dateTime, time } from '../utils/format'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/logs', label: 'Live logs', icon: ScrollText },
  { to: '/incidents', label: 'Incidents', icon: AlertTriangle },
  { to: '/investigator', label: 'AI investigator', icon: Search },
  { to: '/services', label: 'Service health', icon: Share2 },
  { to: '/performance', label: 'Performance', icon: Gauge },
  { to: '/settings', label: 'Settings', icon: Settings },
]
/** Pages whose content depends on the time range. */
const RANGED = ['/', '/logs', '/services', '/performance']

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
  const { pathname } = useLocation()
  useEffect(() => setOpen(false), [pathname])

  const services = useProject<Service[]>('metrics', 'services')
  const active = useProject<Incident[]>('incidents', 'incidents', { status: ['open', 'investigating'] }, { every: 30_000 })
  const environments = [...new Set(services.data?.map((s) => s.environment))].sort()

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-accent focus:px-3 focus:py-1.5 focus:text-page">
        Skip to content
      </a>
      {open && <button type="button" aria-label="Close menu" className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={() => setOpen(false)} />}
      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-40 flex w-56 flex-col border-r border-line bg-side transition-transform lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0',
          open ? 'translate-x-0' : 'invisible -translate-x-full lg:visible',
        )}
      >
        <div className="flex h-13 items-center px-4">
          <Logo />
        </div>
        <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={keep(to)}
              end={end}
              className={({ isActive }) =>
                clsx(
                  'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors',
                  isActive ? 'bg-raised font-medium text-ink' : 'text-soft hover:text-ink',
                )
              }
            >
              <Icon size={15} aria-hidden />
              {label}
              {to === '/incidents' && Boolean(active.data?.length) && (
                <span className="num ml-auto rounded bg-bad/15 px-1.5 text-xs text-bad">
                  {active.data?.length}
                  <span className="sr-only"> active</span>
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-2 border-t border-line p-3">
          <div className="min-w-0 flex-1 text-[13px] leading-tight">
            <p className="truncate font-medium">{me?.user.name}</p>
            <p className="text-xs text-soft">{project && project.role[0].toUpperCase() + project.role.slice(1)}</p>
          </div>
          <Button tone="quiet" className="px-2" aria-label="Sign out" title="Sign out" onClick={() => void leave()}>
            <LogOut size={15} />
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex min-h-13 flex-wrap items-center gap-2 border-b border-line bg-page/95 px-4 py-2 backdrop-blur">
          <Button tone="quiet" className="px-1.5 lg:hidden" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X size={18} /> : <Menu size={18} />}
          </Button>
          <Select className="w-auto max-w-44" aria-label="Project" value={project?.id} onChange={(e) => selectProject(e.target.value)}>
            {me?.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          {environments.length > 1 && (
            <Select className="w-auto" aria-label="Environment" value={range.environment ?? ''} onChange={(e) => range.setEnvironment(e.target.value || null)}>
              <option value="">All environments</option>
              {environments.map((e) => (
                <option key={e}>{e}</option>
              ))}
            </Select>
          )}
          <div className="ml-auto flex items-center gap-3">
            <LiveIndicator state={live} />
            {RANGED.includes(pathname) &&
              (range.fixed ? (
                <span className="num inline-flex h-8 items-center gap-2 rounded-md border border-accent/60 pl-2.5 text-[13px]">
                  <span className="hidden sm:inline">
                    {dateTime(range.fixed.from)} to {time(range.fixed.to)}
                  </span>
                  <span className="sm:hidden">Custom</span>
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
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1500px] flex-1 p-4 lg:p-5">
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}

function LiveIndicator({ state }: { state: LiveState }) {
  return (
    <span role="status" className={clsx('inline-flex items-center gap-1.5 text-xs', state === 'paused' ? 'text-warn' : 'text-soft')}>
      <Activity size={13} className={state === 'live' ? 'text-good' : ''} aria-hidden />
      <span className="hidden sm:inline">
        {state === 'live' ? 'Live' : state === 'paused' ? 'Live updates paused, reconnecting' : 'Connecting'}
      </span>
    </span>
  )
}
