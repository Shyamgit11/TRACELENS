import { useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useState } from 'react'
import { api } from '../services/api'
import { useAuth } from './useAuth'

/** Which cached data each kind of notice makes stale. */
const STALE: Record<string, string[]> = {
  logs: ['logs'],
  metrics: ['metrics'],
  anomalies: ['anomalies', 'metrics', 'incidents'],
  incidents: ['incidents', 'metrics', 'events'],
  investigations: ['investigations', 'incidents', 'events'],
  deployments: ['events', 'metrics'],
}

export type LiveState = 'connecting' | 'live' | 'paused'
/** The server sends something at least every 20 seconds. Longer silence means a dead connection. */
const SILENT_AFTER = 50_000

export const LiveContext = createContext<LiveState>('connecting')
export const useLiveState = () => useContext(LiveContext)

/** Notices say what changed; the data is then fetched again over REST. */
export function useLive(): LiveState {
  const { project } = useAuth()
  const client = useQueryClient()
  const [state, setState] = useState<LiveState>('connecting')
  const id = project?.id

  useEffect(() => {
    if (!id) return
    let socket: WebSocket | undefined
    let timer: ReturnType<typeof setTimeout>
    let attempts = 0
    let stopped = false
    let heard = Date.now()

    const retry = () => {
      if (stopped) return
      setState('paused')
      timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempts++) + Math.random() * 500)
    }
    const connect = async () => {
      try {
        const { ticket } = await api<{ ticket: string }>('POST', `/projects/${id}/live-ticket`)
        if (stopped) return
        const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
        socket = new WebSocket(`${scheme}://${location.host}/api/v1/live?ticket=${ticket}`)
        heard = Date.now()
        socket.onmessage = (event) => {
          heard = Date.now()
          const { topic } = JSON.parse(event.data as string) as { topic: string }
          if (topic === 'ready') {
            // Something may have changed while the connection was down.
            if (attempts) void client.invalidateQueries()
            attempts = 0
            setState('live')
          }
          for (const key of STALE[topic] ?? []) void client.invalidateQueries({ queryKey: [key] })
        }
        socket.onclose = retry
      } catch {
        retry()
      }
    }
    void connect()
    const watch = setInterval(() => {
      // A laptop that slept, or a network that vanished, never reports a close.
      if (socket?.readyState === WebSocket.OPEN && Date.now() - heard > SILENT_AFTER) socket.close()
    }, 10_000)
    return () => {
      stopped = true
      clearInterval(watch)
      clearTimeout(timer)
      if (socket) socket.onclose = null
      socket?.close()
    }
  }, [id, client])
  return state
}
