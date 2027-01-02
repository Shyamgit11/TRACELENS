import { useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ApiError, api, refresh, setToken, whenSignedOut } from '../services/api'
import type { Me, Project, Session } from '../types'

interface Auth {
  me: Me | null
  loading: boolean
  unreachable: string | null
  project: Project | null
  canEdit: boolean
  isAdmin: boolean
  selectProject: (id: string) => void
  enter: (path: '/auth/login' | '/auth/register', body: object) => Promise<void>
  leave: () => Promise<void>
  reload: () => Promise<void>
}

const Context = createContext<Auth | null>(null)
const KEY = 'tracelens.project'

const remembered = () => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)
  const [unreachable, setUnreachable] = useState<string | null>(null)
  const [projectId, setProjectId] = useState(remembered)

  const accept = useCallback((session: Session) => {
    setToken(session.access_token)
    setMe({ user: session.user, projects: session.projects })
  }, [])

  useEffect(() => {
    whenSignedOut(() => {
      setMe(null)
      client.clear()
    })
    refresh()
      .then(accept)
      .catch((e: unknown) => {
        if (!(e instanceof ApiError && e.status === 401)) setUnreachable((e as Error).message)
      })
      .finally(() => setLoading(false))
  }, [accept, client])

  const project = me?.projects.find((p) => p.id === projectId) ?? me?.projects[0] ?? null
  const value = useMemo<Auth>(
    () => ({
      me,
      loading,
      unreachable,
      project,
      canEdit: project !== null && project.role !== 'viewer',
      isAdmin: project?.role === 'admin' || project?.role === 'owner',
      selectProject(id) {
        setProjectId(id)
        try {
          localStorage.setItem(KEY, id)
        } catch {
          // The choice simply lasts until the page is closed.
        }
      },
      async enter(path, body) {
        accept(await api<Session>('POST', path, body))
        setUnreachable(null)
      },
      async leave() {
        await api('POST', '/auth/logout').catch(() => {})
        setToken(null)
        setMe(null)
        client.clear()
      },
      async reload() {
        setMe(await api<Me>('GET', '/auth/me'))
      },
    }),
    [me, loading, unreachable, project, accept, client],
  )
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useAuth(): Auth {
  const value = useContext(Context)
  if (!value) throw new Error('useAuth needs AuthProvider')
  return value
}
