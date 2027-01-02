import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { statementsOf } from '../src/components/Evidence'
import { matches } from '../src/components/Palette'
import { Split } from '../src/components/Split'
import { path } from '../src/components/Trace'
import { LiveContext, useLive } from '../src/hooks/useLive'
import { detectionOrder } from '../src/pages/Infrastructure'
import { activeAt } from '../src/pages/Telemetry'
import { Constellation } from '../src/scene/Constellation'
import { altitude, buildScene, particlesFor, speedFor } from '../src/scene/model'
import type { Incident, Investigation, Topology } from '../src/types'

afterEach(cleanup)
vi.mock('../src/hooks/useAuth', () => ({ useAuth: () => ({ project: { id: 'p', role: 'owner' }, canEdit: true }) }))

const service = (name: string, more: object = {}) => ({ id: name, name, status: 'healthy', requests: 1200, error_rate: 0, p95_ms: 80, is_simulated: false, ...more })
const topology = (services: object[], links: [string, string][]) => ({ services, links: links.map(([caller, callee]) => ({ caller, callee })) }) as unknown as Topology
const SHOP = topology(
  [service('gateway'), service('orders'), service('payments', { status: 'degraded', error_rate: 0.5, p95_ms: 900 }), service('inventory', { requests: 0, error_rate: null, p95_ms: null })],
  [['gateway', 'orders'], ['orders', 'payments'], ['orders', 'inventory']],
)

describe('3D scene model', () => {
  const scene = buildScene(SHOP, 120)
  const node = (name: string) => scene.nodes.find((n) => n.name === name)
  const link = (id: string) => scene.links.find((l) => l.id === id)

  it('places services further out the more calls they are from the entry', () => {
    const distance = (name: string) => Math.hypot(node(name)?.position[0] ?? 0, node(name)?.position[2] ?? 0)
    expect(distance('gateway')).toBeLessThan(distance('orders'))
    expect(distance('orders')).toBeLessThan(distance('payments'))
    expect(distance('payments')).toBeCloseTo(distance('inventory'))
  })
  it('raises slow services and keeps unknown latency on the plane', () => {
    expect(altitude(900)).toBeGreaterThan(altitude(80))
    expect(altitude(null)).toBe(0)
  })
  it('draws no traffic where there is none, and failures in proportion', () => {
    expect(link('orders>inventory')?.particles).toBe(0)
    const payments = link('orders>payments')
    expect(payments?.failed).toBe(Math.round((payments?.particles ?? 0) / 2))
    expect(link('gateway>orders')?.failed).toBe(0)
  })
  it('shows even a rare failure, and slows lights down with latency', () => {
    const rare = buildScene(topology([service('a'), service('b', { error_rate: 0.0001 })], [['a', 'b']]), 120)
    expect(rare.links[0].failed).toBe(1)
    expect(speedFor(2000)).toBeLessThan(speedFor(50))
    expect(particlesFor(1e9)).toBeLessThanOrEqual(48)
  })
  it('keeps two services on the same ring apart and survives a cycle', () => {
    const [a, b] = [node('payments'), node('inventory')]
    expect(Math.hypot((a?.position[0] ?? 0) - (b?.position[0] ?? 0), (a?.position[2] ?? 0) - (b?.position[2] ?? 0))).toBeGreaterThan(3)
    const loop = buildScene(topology([service('a'), service('b')], [['a', 'b'], ['b', 'a']]), 60)
    expect(loop.nodes.every((n) => n.position.every(Number.isFinite))).toBe(true)
  })
  it('marks only links between affected services', () => {
    const shown = buildScene(SHOP, 120, [{ name: 'orders', rank: 0 }, { name: 'payments', rank: 1 }])
    expect(shown.links.filter((l) => l.affected).map((l) => l.id)).toEqual(['orders>payments'])
  })
})

describe('order of detection', () => {
  const at = (s: number) => new Date(s * 1000).toISOString()
  it('gives services detected at the same moment the same place', () => {
    const anomalies = [['payments', 100], ['orders', 100], ['gateway', 130], ['payments', 160]].map(([service, s]) => ({ service, detected_at: at(Number(s)) }))
    expect(detectionOrder({ service: 'payments', detected_at: at(200), anomalies } as never)).toEqual([
      { name: 'orders', rank: 0 },
      { name: 'payments', rank: 0 },
      { name: 'gateway', rank: 1 },
    ])
  })
})

describe('without WebGL', () => {
  it('shows a flat map that can still be used', () => {
    const chosen = vi.fn()
    render(<Constellation data={SHOP} seconds={120} updatedAt={Date.now()} onSelect={chosen} />)
    expect(screen.getByText('3D is not available here')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /payments/ }))
    expect(chosen).toHaveBeenCalledWith('payments')
  })
  it('never lets old readings pass as live', () => {
    const view = (state: 'live' | 'paused', live = true) => (
      <LiveContext value={state}>
        <Constellation data={SHOP} seconds={120} updatedAt={Date.now()} live={live} onSelect={() => {}} />
      </LiveContext>
    )
    const { rerender } = render(view('live'))
    expect(screen.queryByText(/Signal lost/)).toBeNull()
    rerender(view('paused'))
    expect(screen.getByText(/Signal lost/)).toBeTruthy()
    rerender(view('paused', false)) // A period in the past was asked for.
    expect(screen.queryByText(/Signal lost/)).toBeNull()
  })
})

describe('charts', () => {
  it('break where data is missing', () => {
    expect(path([[0, 1], [1, 1], null, [3, 2], [4, 2]])).toBe('M0.0 1.0L1.0 1.0M3.0 2.0L4.0 2.0')
  })
})

describe('command palette', () => {
  it('finds words in any order', () => {
    expect(matches('#10 High error rate on payments', 'payments error')).toBe(true)
    expect(matches('Logs of payments', 'orders')).toBe(false)
  })
})

describe('resizable panels', () => {
  it('can be resized with the keyboard and remember their size', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    render(<Split id="t" left="l" centre="c" right="r" />)
    const handle = screen.getByRole('separator', { name: 'Resize the right panel' })
    const before = Number(handle.getAttribute('aria-valuenow'))
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(Number(handle.getAttribute('aria-valuenow'))).toBe(before + 16)
    expect(JSON.parse(localStorage.getItem('tracelens.split.t') ?? '[]')[1]).toBe(before + 16)
    vi.unstubAllGlobals()
  })
})

describe('logs', () => {
  it('are matched with incidents by time', () => {
    const incident = { id: 'i', detected_at: '2026-01-01T10:00:00Z', last_activity_at: '2026-01-01T10:20:00Z' } as Incident
    expect(activeAt([incident], '2026-01-01T09:57:00Z')).toHaveLength(1)
    expect(activeAt([incident], '2026-01-01T09:30:00Z')).toHaveLength(0)
  })
})

describe('evidence graph', () => {
  it('puts the probable cause first, and shows nothing for an unfinished run', () => {
    const result = { probable_cause: { statement: 'c', evidence_ids: ['L1'] }, supporting_evidence: [{ statement: 's', evidence_ids: ['M1'] }], potential_impact: null }
    expect(statementsOf({ mode: 'ai', result } as unknown as Investigation).map((s) => s.ids)).toEqual([['L1'], ['M1']])
    expect(statementsOf({ mode: null, result: null } as unknown as Investigation)).toEqual([])
  })
})

describe('live connection', () => {
  class Socket {
    static OPEN = 1
    static all: Socket[] = []
    readyState = 1
    onmessage: ((e: { data: string }) => void) | null = null
    onclose: (() => void) | null = null
    constructor() {
      Socket.all.push(this)
    }
    close() {
      this.readyState = 3
      this.onclose?.()
    }
    say(topic: string) {
      this.onmessage?.({ data: JSON.stringify({ topic }) })
    }
  }
  const State = () => <p data-testid="state">{useLive()}</p>
  const state = () => screen.getByTestId('state').textContent
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const open = async () => {
    Socket.all = []
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', Socket)
    vi.stubGlobal('fetch', async () => new Response('{"ticket":"t"}'))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <State />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await wait(1)
    act(() => Socket.all[0].say('ready'))
  }
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('reconnects after the connection closes', async () => {
    await open()
    expect(state()).toBe('live')
    act(() => Socket.all[0].close())
    expect(state()).toBe('paused')
    await wait(2000)
    expect(Socket.all).toHaveLength(2)
    act(() => Socket.all[1].say('ready'))
    expect(state()).toBe('live')
  })
  it('notices a connection that went silent', async () => {
    await open()
    await wait(40_000)
    act(() => Socket.all[0].say('ping'))
    await wait(40_000)
    expect(state()).toBe('live')
    await wait(25_000)
    expect(Socket.all.length).toBeGreaterThan(1)
  })
})
