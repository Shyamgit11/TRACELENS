import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { merge } from '../src/components/charts'
import { InvestigationView } from '../src/components/Investigation'
import { layout } from '../src/components/TopologyMap'
import { ApiError, api, setToken, whenSignedOut } from '../src/services/api'
import type { Investigation, Topology } from '../src/types'
import { change, duration, percent } from '../src/utils/format'

describe('formatting', () => {
  it('never turns a missing value into zero', () => {
    expect(percent(null)).toBe('–')
    expect(duration(undefined)).toBe('–')
    expect(change(5, 0)).toBeNull()
  })
  it('keeps small error rates visible', () => {
    expect(percent(0.0004)).toBe('0.04%')
    expect(percent(0)).toBe('0%')
    expect(percent(0.42)).toBe('42%')
  })
})

describe('anomaly shading', () => {
  it('joins overlapping periods and drops those outside the chart', () => {
    const at = (s: number) => new Date(s * 1000).toISOString()
    const mark = (a: number, b: number) => ({ detected_at: at(a), last_seen_at: at(b) })
    expect(merge([mark(100, 200), mark(110, 260), mark(400, 500), mark(1, 2)], 60_000, 450_000)).toEqual([
      [70_000, 260_000],
      [370_000, 450_000],
    ])
  })
})

describe('topology layout', () => {
  const topology = (links: [string, string][]) =>
    ({
      services: [...new Set(links.flat())].map((name) => ({ id: name, name })),
      links: links.map(([caller, callee]) => ({ caller, callee })),
    }) as unknown as Topology
  it('places callers left of what they call', () => {
    const { at } = layout(topology([['orders', 'payments'], ['gateway', 'orders'], ['gateway', 'payments']]))
    const x = (n: string) => at.get(n)?.x ?? -1
    expect(x('gateway')).toBeLessThan(x('orders'))
    expect(x('orders')).toBeLessThan(x('payments'))
  })
  it('survives a cycle', () => {
    expect(layout(topology([['a', 'b'], ['b', 'a']])).at.size).toBe(2)
  })
})

describe('api client', () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  let calls: string[]
  beforeEach(() => {
    calls = []
    setToken('old')
  })
  afterEach(() => vi.unstubAllGlobals())

  it('refreshes once for several expired requests, then repeats them', async () => {
    let valid = false
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url)
      if (url.endsWith('/auth/refresh')) {
        valid = true
        return json(200, { access_token: 'new' })
      }
      return valid ? json(200, { ok: true }) : json(401, {})
    })
    await Promise.all([api('GET', '/a'), api('GET', '/b')])
    expect(calls.filter((c) => c.endsWith('/refresh'))).toHaveLength(1)
  })

  it('signs out when the session cannot be refreshed', async () => {
    const signedOut = vi.fn()
    whenSignedOut(signedOut)
    vi.stubGlobal('fetch', async () => json(401, { error: { code: 'unauthorized', message: 'Sign in again' } }))
    await expect(api('GET', '/a')).rejects.toBeInstanceOf(ApiError)
    expect(signedOut).toHaveBeenCalledOnce()
  })

  it('explains an unreachable server', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('failed')
    })
    await expect(api('GET', '/a')).rejects.toThrow('cannot be reached')
  })
})

describe('investigation view', () => {
  const evidence = {
    window: { start: '2026-01-01T00:00:00Z', end: '2026-01-01T00:10:00Z' },
    items_dropped: 0,
    simulated: true,
    items: [{ id: 'L1', kind: 'log', service: 'payments', level: 'ERROR', template: 't', example: '<img src=x onerror=alert(1)>', count: 9, count_in_previous_period: 0, log_group_id: 'g' }],
  }
  const show = (run: object) =>
    render(
      <MemoryRouter>
        <InvestigationView run={{ id: 'r', status: 'completed', evidence, ...run } as unknown as Investigation} />
      </MemoryRouter>,
    )

  it('labels an AI answer as a hypothesis and opens its evidence', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    show({
      mode: 'ai',
      model: 'm',
      result: {
        outcome: 'hypothesis', summary: 's', probable_cause: { statement: 'The pool may be full.', evidence_ids: ['L1'] },
        supporting_evidence: [], affected_services: [], potential_impact: null, investigation_steps: [], remediation: [],
        similar_cases: [], confidence: 'medium', confidence_reason: 'c', missing_evidence: [],
      },
    })
    expect(screen.getByText('AI hypothesis, not a confirmed cause')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Show evidence L1' }))
    await vi.waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled())
  })

  it('says when no AI was used, and shows hostile log text as text', () => {
    const { container } = show({
      mode: 'evidence_only', fallback_reason: 'No AI provider is configured',
      result: { timeline: [], affected_services: [], deepest_affected: [], normal_services: [], new_errors: [], similar_cases: [] },
    })
    expect(container.textContent).toContain('written without AI')
    expect(container.querySelector('img')).toBeNull()
  })
})
