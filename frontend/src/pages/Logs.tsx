import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { Pause, Play } from 'lucide-react'
import { Fragment, useDeferredValue, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button, Empty, LevelTag, PageHeader, Panel, Result, SearchInput, Select, SimulatedTag, td, th } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useProject } from '../hooks/useData'
import { useRange } from '../hooks/useRange'
import { api, query } from '../services/api'
import type { Level, LogGroup, LogPage, Service } from '../types'
import { ago, dateTime, number, time } from '../utils/format'

const LEVELS: Level[] = ['CRITICAL', 'ERROR', 'WARNING', 'INFO', 'DEBUG']

export default function Logs() {
  const { project } = useAuth()
  const range = useRange()
  const [search, setSearch] = useSearchParams()
  const [text, setText] = useState(search.get('q') ?? '')
  const q = useDeferredValue(text.trim())
  const [paused, setPaused] = useState(false)
  const [opened, setOpened] = useState<number | null>(null)
  const level = search.getAll('level')
  const service = search.get('service')
  const group = search.get('group')
  const grouped = search.get('view') === 'recurring'

  const set = (changes: Record<string, string | string[] | null>) =>
    setSearch((old) => {
      const next = new URLSearchParams(old)
      for (const [key, value] of Object.entries(changes)) {
        next.delete(key)
        for (const v of [value ?? []].flat()) next.append(key, v)
      }
      return next
    })

  const services = useProject<Service[]>('metrics', 'services')
  const filters = { q, level, service_id: service, group_id: group }
  const live = !paused && !range.fixed && !grouped
  const logs = useInfiniteQuery({
    // Pausing moves to another key, so live notices no longer refresh the rows being read.
    queryKey: [live ? 'logs' : 'logs-paused', project?.id, filters, range.key],
    queryFn: ({ pageParam }) =>
      api<LogPage>('GET', `/projects/${project?.id}/logs${query({ ...range.params(), ...filters, cursor: pageParam, limit: '100' })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
    enabled: !grouped,
  })
  const groups = useProject<LogGroup[]>('logs', grouped ? 'log-groups' : null, { level, service_id: service }, { ranged: true })
  const rows = logs.data?.pages.flatMap((p) => p.items)

  return (
    <>
      <PageHeader
        title="Live logs"
        actions={
          <>
            <div role="group" aria-label="View" className="flex rounded-md border border-line p-0.5">
              {[
                ['All logs', null],
                ['Recurring errors', 'recurring'],
              ].map(([name, view]) => (
                <Button key={name} tone="quiet" aria-pressed={grouped === (view === 'recurring')} className="h-7 aria-pressed:bg-raised aria-pressed:text-ink" onClick={() => set({ view, group: null })}>
                  {name}
                </Button>
              ))}
            </div>
            {!grouped && !range.fixed && (
              <Button onClick={() => setPaused(!paused)}>
                {paused ? <Play size={14} /> : <Pause size={14} />}
                {paused ? 'Resume' : 'Pause'}
              </Button>
            )}
          </>
        }
      />
      <Panel flush>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          {!grouped && <SearchInput className="w-full sm:w-72" placeholder="Search messages" aria-label="Search messages" value={text} onChange={(e) => setText(e.target.value)} />}
          <Select className="w-auto" aria-label="Service" value={service ?? ''} onChange={(e) => set({ service: e.target.value || null })}>
            <option value="">All services</option>
            {services.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <fieldset className="flex flex-wrap gap-1">
            <legend className="sr-only">Severity</legend>
            {LEVELS.map((l) => (
              <Button
                key={l}
                tone="quiet"
                aria-pressed={level.includes(l)}
                className="px-2 aria-pressed:bg-raised aria-pressed:ring-1 aria-pressed:ring-edge"
                onClick={() => set({ level: level.includes(l) ? level.filter((x) => x !== l) : [...level, l] })}
              >
                <LevelTag value={l} />
              </Button>
            ))}
          </fieldset>
          {group && (
            <Button className="ml-auto" onClick={() => set({ group: null })}>
              One error group. Show all
            </Button>
          )}
        </div>

        {grouped ? (
          <Result query={groups} empty={<Empty title="No recurring errors in this range" />}>
            {(list) => (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[46rem] text-[13px]">
                  <thead className="border-b border-line">
                    <tr>
                      <th className={th}>Level</th>
                      <th className={th}>Service</th>
                      <th className={th}>Message</th>
                      <th className={clsx(th, 'text-right')}>In range</th>
                      <th className={clsx(th, 'text-right')}>All time</th>
                      <th className={th}>First seen</th>
                      <th className={th}>Last seen</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {list.map((g) => (
                      <tr key={g.id} className="hover:bg-raised">
                        <td className={td}>
                          <LevelTag value={g.level} />
                        </td>
                        <td className={td}>{g.service}</td>
                        <td className={clsx(td, 'font-mono text-xs leading-5')}>
                          <button type="button" className="text-left break-words hover:underline" onClick={() => set({ group: g.id, view: null })}>
                            {g.template}
                          </button>
                        </td>
                        <td className={clsx(td, 'num text-right')}>{number(g.count_in_range)}</td>
                        <td className={clsx(td, 'num text-right text-soft')}>{number(g.count)}</td>
                        <td className={clsx(td, 'num whitespace-nowrap text-soft')}>{dateTime(g.first_seen)}</td>
                        <td className={clsx(td, 'num whitespace-nowrap text-soft')}>{ago(g.last_seen)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Result>
        ) : (
          <Result query={{ ...logs, data: rows }} lines={12} empty={<Empty title="No logs match">Try a longer time range or fewer filters.</Empty>}>
            {(list) => (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[46rem] table-fixed text-[13px]">
                  <thead className="border-b border-line">
                    <tr>
                      <th className={clsx(th, 'w-24')}>Time</th>
                      <th className={clsx(th, 'w-24')}>Level</th>
                      <th className={clsx(th, 'w-28')}>Service</th>
                      <th className={th}>Message</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono text-xs leading-5">
                    {list.map((l) => (
                      <Fragment key={l.id}>
                        <tr className={clsx('cursor-pointer border-b border-line/50 hover:bg-raised', opened === l.id && 'bg-raised')} onClick={() => setOpened(opened === l.id ? null : l.id)}>
                          <td className="num px-3 py-1 text-soft">
                            <button type="button" aria-expanded={opened === l.id} aria-label={`Details of the log at ${time(l.ts)}`}>
                              {time(l.ts)}
                            </button>
                          </td>
                          <td className="px-3 py-1">
                            <LevelTag value={l.level} />
                          </td>
                          <td className="truncate px-3 py-1">{l.service}</td>
                          <td className={clsx('px-3 py-1', opened === l.id ? 'break-words' : 'truncate')}>{l.message}</td>
                        </tr>
                        {opened === l.id && (
                          <tr className="border-b border-line bg-raised">
                            <td colSpan={4} className="px-3 pt-1 pb-3">
                              <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                                <dt className="text-soft">time</dt>
                                <dd>{new Date(l.ts).toISOString()}</dd>
                                {l.trace_id && (
                                  <>
                                    <dt className="text-soft">trace_id</dt>
                                    <dd className="break-all">
                                      {l.trace_id}
                                    </dd>
                                  </>
                                )}
                                {Object.entries(l.attributes).map(([k, v]) => (
                                  <Fragment key={k}>
                                    <dt className="truncate text-soft">{k}</dt>
                                    <dd className="break-words">{typeof v === 'string' ? v : JSON.stringify(v)}</dd>
                                  </Fragment>
                                ))}
                              </dl>
                              <div className="mt-2 flex items-center gap-2 font-sans">
                                {l.log_group_id && (
                                  <Button onClick={() => set({ group: l.log_group_id })}>Show similar</Button>
                                )}
                                {l.is_simulated && <SimulatedTag />}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
                {logs.hasNextPage && (
                  <div className="p-3 text-center">
                    <Button disabled={logs.isFetchingNextPage} onClick={() => { setPaused(true); void logs.fetchNextPage() }}>
                      {logs.isFetchingNextPage ? 'Loading' : 'Load older logs'}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </Result>
        )}
      </Panel>
    </>
  )
}
