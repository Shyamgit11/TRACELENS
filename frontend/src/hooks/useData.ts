import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, query } from '../services/api'
import { useAuth } from './useAuth'
import { useRange } from './useRange'

type Params = Record<string, string | string[] | undefined | null>

/** Read something inside the current project. The first part of the key is the topic that live
 *  updates use to refresh it. */
export function useProject<T>(
  topic: string,
  path: string | null,
  params: Params = {},
  options: { ranged?: boolean; every?: number; last?: number } = {},
) {
  const { project } = useAuth()
  const range = useRange()
  const { ranged = false, every, last } = options
  /** `last` minutes instead of the chosen range, for "right now". A fixed range always wins. */
  const window = () => {
    if (!ranged) return {}
    const chosen = range.params()
    return last && !range.fixed ? { ...chosen, from: new Date(Date.now() - last * 60_000).toISOString() } : chosen
  }
  return useQuery({
    queryKey: [topic, project?.id, path, params, ranged ? range.key : null, last ?? null],
    queryFn: () =>
      api<T>('GET', `/projects/${project?.id}/${path}${query({ ...window(), ...params })}`),
    enabled: Boolean(project && path),
    placeholderData: keepPreviousData,
    refetchInterval: ranged && range.fixed ? false : every,
  })
}

/** Change something inside the current project, then refresh the topics it affects. */
export function useChange<B = void, T = unknown>(method: string, path: string | ((body: B) => string), topics: string[]) {
  const { project } = useAuth()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: B) =>
      api<T>(
        method,
        `/projects/${project?.id}/${typeof path === 'function' ? path(body) : path}`,
        // When the path is built from the argument, only an object can still hold a body.
        typeof path !== 'function' ? (body ?? undefined) : bodyOf(body),
      ),
    onSettled: () => Promise.all(topics.map((topic) => client.invalidateQueries({ queryKey: [topic] }))),
  })
}

function bodyOf(argument: unknown): unknown {
  if (typeof argument !== 'object' || argument === null) return undefined
  const { id: _, ...rest } = argument as Record<string, unknown>
  return rest
}
