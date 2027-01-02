import clsx from 'clsx'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Button, Dialog, Empty, Field, FormError, Input, Page, PageHeader, Panel, Result, Select, SeverityTag, SimulatedTag, StatusTag, td, th } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useChange, useProject } from '../hooks/useData'
import { useKeep } from '../hooks/useRange'
import type { Incident, IncidentDetail, Service } from '../types'
import { ago, dateTime, span } from '../utils/format'

const SEVERITY = ['low', 'medium', 'high', 'critical']
const STATUS = ['open', 'investigating', 'resolved', 'closed']
type SortKey = 'number' | 'severity' | 'status' | 'service'

export default function Incidents() {
  const { canEdit } = useAuth()
  const keep = useKeep()
  const [search, setSearch] = useSearchParams()
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: 'number', down: true })
  const [creating, setCreating] = useState(false)
  const filter = { status: search.get('status'), severity: search.get('severity'), service_id: search.get('service') }
  const set = (key: string, value: string) =>
    setSearch((old) => {
      const next = new URLSearchParams(old)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    })
  const incidents = useProject<Incident[]>('incidents', 'incidents', filter)
  const services = useProject<Service[]>('metrics', 'services')

  const rank = (i: Incident) =>
    sort.key === 'severity' ? SEVERITY.indexOf(i.severity) : sort.key === 'status' ? STATUS.indexOf(i.status) : i[sort.key]
  const sorted = (list: Incident[]) =>
    [...list].sort((a, b) => {
      const [x, y] = [rank(a), rank(b)]
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1)
    })
  const Head = ({ name, by, className }: { name: string; by: SortKey; className?: string }) => (
    <th className={clsx(th, className)} aria-sort={sort.key === by ? (sort.down ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort({ key: by, down: sort.key === by ? !sort.down : true })}>
        {name}
        {sort.key === by && (sort.down ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
      </button>
    </th>
  )

  return (
    <Page>
      <PageHeader
        title="Incidents"
        actions={
          canEdit && (
            <Button tone="primary" onClick={() => setCreating(true)}>
              Open incident
            </Button>
          )
        }
      />
      <Panel flush>
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          <Select className="w-auto" aria-label="Status" value={filter.status ?? ''} onChange={(e) => set('status', e.target.value)}>
            <option value="">Any status</option>
            {STATUS.map((s) => (
              <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
            ))}
          </Select>
          <Select className="w-auto" aria-label="Severity" value={filter.severity ?? ''} onChange={(e) => set('severity', e.target.value)}>
            <option value="">Any severity</option>
            {SEVERITY.map((s) => (
              <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
            ))}
          </Select>
          <Select className="w-auto" aria-label="Service" value={filter.service_id ?? ''} onChange={(e) => set('service', e.target.value)}>
            <option value="">Any service</option>
            {services.data?.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        </div>
        <Result query={incidents} empty={<Empty title="No incidents match">TraceLens opens one when a metric stays abnormal for more than a minute.</Empty>}>
          {(list) => (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[52rem] text-[13px]">
                <thead className="border-b border-line">
                  <tr>
                    <Head name="Incident" by="number" />
                    <Head name="Severity" by="severity" />
                    <Head name="Status" by="status" />
                    <Head name="Service" by="service" />
                    <th className={th}>Assigned to</th>
                    <th className={th}>Detected</th>
                    <th className={th}>Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {sorted(list).map((i) => (
                    <tr key={i.id} className="hover:bg-raised">
                      <td className={td}>
                        <Link to={keep(`/incidents/${i.id}`)} className="flex items-baseline gap-3 font-medium hover:underline">
                          <span className="num font-mono text-xs font-normal text-soft">#{i.number}</span>
                          {i.title}
                          {i.is_simulated && <SimulatedTag />}
                        </Link>
                      </td>
                      <td className={td}><SeverityTag value={i.severity} /></td>
                      <td className={td}><StatusTag value={i.status} /></td>
                      <td className={td}>{i.service}</td>
                      <td className={clsx(td, !i.assignee && 'text-soft')}>{i.assignee?.name ?? 'Nobody'}</td>
                      <td className={clsx(td, 'num whitespace-nowrap')} title={dateTime(i.detected_at)}>{ago(i.detected_at)}</td>
                      <td className={clsx(td, 'num whitespace-nowrap text-soft')}>{span(i.detected_at, i.resolved_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Result>
      </Panel>
      {creating && <CreateDialog services={services.data ?? []} onClose={() => setCreating(false)} />}
    </Page>
  )
}

function CreateDialog({ services, onClose }: { services: Service[]; onClose: () => void }) {
  const navigate = useNavigate()
  const create = useChange<object, IncidentDetail>('POST', 'incidents', ['incidents', 'metrics', 'events'])
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    create.mutate(Object.fromEntries(new FormData(e.currentTarget)), { onSuccess: (i) => void navigate(`/incidents/${i.id}`) })
  }
  return (
    <Dialog title="Open incident" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="What is wrong?">
          <Input name="title" required minLength={3} maxLength={200} placeholder="Checkout fails for some orders" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Service">
            <Select name="service_id" required>
              {services.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Severity">
            <Select name="severity" defaultValue="medium">
              {SEVERITY.map((s) => (
                <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Details">
          <textarea name="description" maxLength={5000} rows={4} className="w-full rounded-md border border-edge/70 bg-page p-2.5" />
        </Field>
        <FormError error={create.error} />
        <Button type="submit" tone="primary" disabled={create.isPending || !services.length}>Open incident</Button>
        {!services.length && <p className="text-[13px] text-soft">Connect a service first.</p>}
      </form>
    </Dialog>
  )
}
