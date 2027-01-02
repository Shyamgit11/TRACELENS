import { useMutation, useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { Check, Copy } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Button, Dialog, Empty, Field, FormError, Input, Page, PageHeader, Panel, Result, Select, td, th } from '../components/ui'
import { useAuth } from '../hooks/useAuth'
import { useChange, useProject } from '../hooks/useData'
import { api } from '../services/api'
import type { ApiKey, ApiKeyCreated, Audit, Member, Project, Role, SignIn } from '../types'
import { ago, dateTime } from '../utils/format'

export default function Settings() {
  const { project, isAdmin } = useAuth()
  return (
    <Page>
      <PageHeader title="Settings" note={isAdmin ? undefined : 'Only owners and admins can change members and API keys.'} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          {isAdmin && <ApiKeys />}
          <Members />
          <NewProject current={project?.name ?? ''} />
        </div>
        <div className="space-y-5">
          <SignIns />
          {isAdmin && <AuditLog />}
        </div>
      </div>
    </Page>
  )
}

function ApiKeys() {
  const keys = useProject<ApiKey[]>('api-keys', 'api-keys')
  const create = useChange<object, ApiKeyCreated>('POST', 'api-keys', ['api-keys', 'audit'])
  const revoke = useChange<string>('DELETE', (id) => `api-keys/${id}`, ['api-keys', 'audit'])
  const rotate = useChange<string, ApiKeyCreated>('POST', (id) => `api-keys/${id}/rotate`, ['api-keys', 'audit'])
  const [created, setCreated] = useState<ApiKeyCreated | null>(null)
  const [revoking, setRevoking] = useState<ApiKey | null>(null)
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const days = Number(data.get('days'))
    create.mutate(
      { name: data.get('name'), expires_at: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null },
      { onSuccess: (key) => { setCreated(key); form.reset() } },
    )
  }
  return (
    <Panel title="API keys" flush>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3 border-b border-line p-4">
        <div className="min-w-48 flex-1">
          <Field label="Name"><Input name="name" required maxLength={100} placeholder="Payments, production" /></Field>
        </div>
        <Field label="Expires">
          <Select name="days" className="w-auto">
            <option value="90">In 90 days</option>
            <option value="365">In a year</option>
            <option value="">Never</option>
          </Select>
        </Field>
        <Button type="submit" tone="primary" disabled={create.isPending}>Create key</Button>
        <FormError error={create.error} />
      </form>
      <Result query={keys} empty={<Empty title="No API keys yet">Services use a key to send data. A key cannot read anything.</Empty>}>
        {(list) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-[13px]">
              <thead className="border-b border-line">
                <tr>{['Name', 'Starts with', 'Created', 'Last used', 'Status', ''].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Actions</span>}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((k) => {
                  const expired = k.expires_at && new Date(k.expires_at) < new Date()
                  return (
                    <tr key={k.id} className={clsx((k.revoked_at || expired) && 'text-soft')}>
                      <td className={td}>{k.name}</td>
                      <td className={clsx(td, 'font-mono text-xs leading-5')}>tl_{k.prefix}</td>
                      <td className={td}>{dateTime(k.created_at)}</td>
                      <td className={td}>{ago(k.last_used_at)}</td>
                      <td className={td}>{k.revoked_at ? 'Revoked' : expired ? 'Expired' : k.expires_at ? `Until ${dateTime(k.expires_at).slice(0, -3)}` : 'Active'}</td>
                      <td className={clsx(td, 'py-1 text-right whitespace-nowrap')}>
                        {!k.revoked_at && !expired && <Button tone="quiet" title="Get a new key. This one keeps working for 24 hours." disabled={rotate.isPending} onClick={() => rotate.mutate(k.id, { onSuccess: setCreated })}>Rotate</Button>}
                        {!k.revoked_at && <Button tone="quiet" onClick={() => setRevoking(k)}>Revoke</Button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Result>
      {created && <KeyDialog created={created} onClose={() => setCreated(null)} />}
      {revoking && (
        <Dialog title={`Revoke "${revoking.name}"?`} onClose={() => setRevoking(null)}>
          <p className="mb-4 text-soft">Services that use this key stop sending data at once. This cannot be undone.</p>
          <FormError error={revoke.error} />
          <Button tone="danger" disabled={revoke.isPending} onClick={() => revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })}>Revoke key</Button>
        </Dialog>
      )}
    </Panel>
  )
}

function KeyDialog({ created, onClose }: { created: ApiKeyCreated; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const snippet = `lens = TraceLens(\n    endpoint="${location.origin}",\n    api_key=os.environ["TRACELENS_API_KEY"],\n    service="my-service",\n)\nlens.instrument(app)\nlens.capture_logging()`
  const copy = async () => {
    await navigator.clipboard.writeText(created.key)
    setCopied(true)
  }
  return (
    <Dialog title="Copy your key now" onClose={onClose}>
      <p className="mb-3 text-[13px] text-soft">It is shown once. TraceLens keeps only a hash of it.</p>
      <div className="mb-4 flex gap-2">
        <code className="min-w-0 flex-1 rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs break-all">{created.key}</code>
        <Button tone="primary" onClick={() => void copy()}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy'}</Button>
      </div>
      <p className="mb-1.5 text-[13px]">Then add it to a FastAPI service:</p>
      <pre className="overflow-x-auto rounded-md border border-line bg-page p-3 font-mono text-xs">{snippet}</pre>
    </Dialog>
  )
}

function Members() {
  const { isAdmin, me, project, reload } = useAuth()
  const isOwner = project?.role === 'owner'
  const members = useProject<Member[]>('members', 'members')
  const add = useChange<object>('POST', 'members', ['members', 'audit'])
  const role = useChange<{ id: string; role: Role }>('PATCH', ({ id }) => `members/${id}`, ['members', 'audit'])
  const remove = useChange<string>('DELETE', (id) => `members/${id}`, ['members', 'audit'])
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    add.mutate(Object.fromEntries(new FormData(form)), { onSuccess: () => form.reset() })
  }
  return (
    <Panel title="Members" flush>
      {isAdmin && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <div className="min-w-48 flex-1">
            <Field label="Email of a registered person"><Input name="email" type="email" required /></Field>
          </div>
          <Field label="Role">
            <Select name="role" className="w-auto" defaultValue="engineer">
              <option value="viewer">Viewer</option>
              <option value="engineer">Engineer</option>
              <option value="admin">Admin</option>
              {isOwner && <option value="owner">Owner</option>}
            </Select>
          </Field>
          <Button type="submit" disabled={add.isPending}>Add member</Button>
          <FormError error={add.error ?? role.error ?? remove.error} />
        </form>
      )}
      <Result query={members}>
        {(list) => (
          <ul className="divide-y divide-line">
            {list.map((m) => (
              <li key={m.user.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-[13px]">
                <span className="min-w-48 flex-1">
                  <span className="font-medium">{m.user.name}</span>
                  {m.user.id === me?.user.id && <span className="text-soft"> (you)</span>}
                  <span className="block text-soft">{m.user.email}</span>
                </span>
                <Select className="w-auto" aria-label={`Role of ${m.user.name}`} disabled={!isAdmin || (m.role === 'owner' && !isOwner)} value={m.role} onChange={(e) => role.mutate({ id: m.user.id, role: e.target.value as Role }, { onSuccess: () => void reload() })}>
                  <option value="viewer">Viewer</option>
                  <option value="engineer">Engineer</option>
                  <option value="admin">Admin</option>
                  {(isOwner || m.role === 'owner') && <option value="owner">Owner</option>}
                </Select>
                {isAdmin && m.user.id !== me?.user.id && (isOwner || m.role !== 'owner') && <Button tone="quiet" onClick={() => remove.mutate(m.user.id)}>Remove</Button>}
              </li>
            ))}
          </ul>
        )}
      </Result>
      <p className="border-t border-line px-4 py-3 text-[13px] text-soft">Viewers can read. Engineers can also work on incidents. Admins can also manage members and keys. Only owners can change other owners.</p>
    </Panel>
  )
}

const browserName = (agent: string | null) => {
  if (!agent) return 'Unknown browser'
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : null
  const system = /Windows/.test(agent) ? 'Windows' : /Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iOS' : /Mac OS/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : null
  return browser ? `${browser}${system ? ` on ${system}` : ''}` : agent.slice(0, 40)
}

function SignIns() {
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api<SignIn[]>('GET', '/auth/sessions') })
  const end = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await api('DELETE', `/auth/sessions/${id}`)
    },
    onSettled: () => sessions.refetch(),
  })
  const others = sessions.data?.filter((s) => !s.current).map((s) => s.id) ?? []
  return (
    <Panel title="Where you are signed in" flush aside={others.length > 1 && <button type="button" className="hover:text-ink" disabled={end.isPending} onClick={() => end.mutate(others)}>Sign out all others</button>}>
      <Result query={sessions} lines={2}>
        {(list) => (
          <ul className="max-h-64 divide-y divide-line overflow-y-auto">
            {[...list].sort((a, b) => Number(b.current) - Number(a.current)).map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{browserName(s.user_agent)}</span>
                  <span className="block text-soft">Since {dateTime(s.signed_in_at)}</span>
                </span>
                {s.current ? <span className="text-xs text-soft">This browser</span> : <Button tone="quiet" disabled={end.isPending} onClick={() => end.mutate([s.id])}>Sign out</Button>}
              </li>
            ))}
          </ul>
        )}
      </Result>
      <div className="border-t border-line px-4 py-2.5 text-xs text-soft">
        <FormError error={end.error} />
        Signing out another browser takes effect within 15 minutes.
      </div>
    </Panel>
  )
}

const ACTION: Record<string, string> = {
  'project.created': 'created the project',
  'member.added': 'added',
  'member.role_changed': 'changed the role of',
  'member.removed': 'removed',
  'api_key.created': 'created the key',
  'api_key.rotated': 'rotated the key',
  'api_key.revoked': 'revoked the key',
}

function AuditLog() {
  const events = useProject<Audit[]>('audit', 'audit')
  return (
    <Panel title="Changes to access" flush>
      <Result query={events} empty={<Empty title="No changes yet">Changes to members and API keys are listed here.</Empty>}>
        {(list) => (
          <ol className="max-h-96 divide-y divide-line overflow-y-auto" tabIndex={0} aria-label="Changes to access">
            {list.map((e) => (
              <li key={e.id} className="px-4 py-2 text-[13px]">
                <b className="font-medium">{e.actor?.name ?? 'Former member'}</b> {ACTION[e.action] ?? e.action} {e.target}
                {e.action === 'member.role_changed' && ` from ${String(e.data.before)} to ${String(e.data.after)}`}
                <span className="num block text-xs text-soft">{dateTime(e.created_at)}</span>
              </li>
            ))}
          </ol>
        )}
      </Result>
    </Panel>
  )
}

function NewProject({ current }: { current: string }) {
  const { reload, selectProject } = useAuth()
  const create = useMutation({
    mutationFn: (name: string) => api<Project>('POST', '/projects', { name }),
    onSuccess: async (p) => { await reload(); selectProject(p.id) },
  })
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    create.mutate(String(new FormData(e.currentTarget).get('name')))
  }
  return (
    <Panel title="New project">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <Field label="Name" hint={`Data in a new project is separate from ${current}.`}><Input name="name" required maxLength={100} /></Field>
        </div>
        <Button type="submit" className="mb-6" disabled={create.isPending}>Create project</Button>
        <FormError error={create.error} />
      </form>
    </Panel>
  )
}
