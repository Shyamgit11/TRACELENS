import type { Session } from '../types'

export class ApiError extends Error {
  status: number
  code: string
  requestId?: string
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message)
    this.status = status
    this.code = code
    this.requestId = requestId
  }
}

// The access token lives in memory only. The refresh token is in an HttpOnly cookie that
// scripts cannot read.
let accessToken: string | null = null
let onSignedOut = () => {}
let refreshing: Promise<Session> | null = null

export const setToken = (token: string | null) => void (accessToken = token)
export const whenSignedOut = (handler: () => void) => void (onSignedOut = handler)

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {}
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  try {
    return await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'offline', 'The server cannot be reached. Check that it is running.')
  }
}

async function read<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (response.ok) return data as T
  const error = data?.error
  throw new ApiError(
    response.status,
    error?.code ?? 'unknown',
    error?.message ?? `The server answered with status ${response.status}`,
    error?.request_id,
  )
}

/** Refresh tokens work once, so refreshes must never overlap: not in this tab, and not between
 *  tabs, which share the cookie. */
export function refresh(): Promise<Session> {
  refreshing ??= (async () => {
    const run = async () => read<Session>(await send('POST', '/auth/refresh'))
    const session: Session = navigator.locks
      ? await navigator.locks.request('tracelens-refresh', run)
      : await run()
    setToken(session.access_token)
    return session
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response = await send(method, path, body)
  if (response.status === 401 && !path.startsWith('/auth/')) {
    try {
      await refresh()
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setToken(null)
        onSignedOut()
      }
      throw error
    }
    response = await send(method, path, body)
  }
  return read<T>(response)
}

export function query(params: Record<string, string | string[] | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((v) => search.append(key, v))
    else if (value) search.set(key, value)
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}
