import type { Topology } from '../types'

/** What the scene draws, worked out from real telemetry. No React or Three.js here, so it can be
 *  tested, and the 3D code never touches the API. */
export type Vec3 = [number, number, number]
export type Health = 'healthy' | 'degraded' | 'down' | 'unknown'

export interface SceneNode {
  id: string
  name: string
  health: Health
  position: Vec3
  radius: number
  /** Requests per second in the observed window. */
  rps: number
  errorRate: number | null
  p95: number | null
  /** Position in the order of detection when an incident is shown, from 0. */
  order: number | null
  simulated: boolean
}
export interface SceneLink {
  id: string
  from: number
  to: number
  /** Lights travelling on the link, and how many of them are failed requests. */
  particles: number
  failed: number
  /** Trips per second. Slow services get slow lights. */
  speed: number
  /** Both ends belong to the incident being shown. */
  affected: boolean
}
export interface SceneModel {
  nodes: SceneNode[]
  links: SceneLink[]
  rings: number
}

export const RING_GAP = 4.6
const MAX_PARTICLES = 48

/** Longest chain of callers, so the entry service sits in the middle. A cycle simply stops growing. */
export function depths({ services, links }: Pick<Topology, 'services' | 'links'>) {
  const depth = new Map(services.map((s) => [s.name, 0]))
  for (let i = 0; i < services.length; i++) {
    let moved = false
    for (const { caller, callee } of links) {
      const next = Math.min((depth.get(caller) ?? 0) + 1, services.length - 1)
      if (next > (depth.get(callee) ?? 0)) {
        depth.set(callee, next)
        moved = true
      }
    }
    if (!moved) break
  }
  return depth
}

/** Height shows p95 latency on a log scale: 10 ms lies on the plane, 10 s is the highest. */
export const altitude = (p95: number | null) => (p95 == null ? 0 : Math.min(3, Math.max(0, Math.log10(p95 / 10))) * 1.9)
export const radius = (rps: number) => Math.min(1.05, 0.46 + 0.24 * Math.log10(1 + rps))
/** Logarithmic, so a busy link is visibly busier without hiding a quiet one. */
export const particlesFor = (rps: number) => (rps <= 0 ? 0 : Math.min(MAX_PARTICLES, Math.max(1, Math.round(7 * Math.log2(1 + rps)))))
export const speedFor = (p95: number | null) => 0.42 / (1 + Math.log2(1 + (p95 ?? 50) / 60))

function angles(names: string[], wanted: (name: string) => number | null): Map<string, number> {
  const separation = Math.min((2 * Math.PI) / names.length, 1.15)
  const placed = names
    .map((name, i) => ({ name, angle: wanted(name) ?? (i * 2 * Math.PI) / names.length }))
    .sort((a, b) => a.angle - b.angle || a.name.localeCompare(b.name))
  // Push neighbours apart around their shared middle.
  const middle = placed.reduce((sum, p) => sum + p.angle, 0) / placed.length
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 1; i < placed.length; i++) {
      const missing = separation - (placed[i].angle - placed[i - 1].angle)
      if (missing > 0.001) {
        placed[i].angle += missing / 2
        placed[i - 1].angle -= missing / 2
      }
    }
  }
  const shift = middle - placed.reduce((sum, p) => sum + p.angle, 0) / placed.length
  return new Map(placed.map((p) => [p.name, p.angle + shift]))
}

/** An affected service and its place in the order of detection. Equal times share a place. */
export interface Detected {
  name: string
  rank: number
}

export function buildScene(data: Topology, seconds: number, order: Detected[] = []): SceneModel {
  const depth = depths(data)
  const rings = Math.max(0, ...depth.values())
  const callers = new Map<string, string[]>()
  for (const { caller, callee } of data.links) callers.set(callee, [...(callers.get(callee) ?? []), caller])

  const angle = new Map<string, number>()
  for (let d = 0; d <= rings; d++) {
    const names = data.services.filter((s) => depth.get(s.name) === d).map((s) => s.name)
    if (!names.length) continue
    for (const [name, a] of angles(names, (n) => {
      const known = (callers.get(n) ?? []).filter((c) => (depth.get(c) ?? 0) > 0).map((c) => angle.get(c) ?? 0)
      if (!known.length) return names.length === 1 ? 0 : null
      return Math.atan2(known.reduce((s, a) => s + Math.sin(a), 0), known.reduce((s, a) => s + Math.cos(a), 0))
    })) angle.set(name, a)
  }
  const entries = data.services.filter((s) => depth.get(s.name) === 0).length

  const nodes = data.services.map<SceneNode>((s) => {
    const d = depth.get(s.name) ?? 0
    const r = d * RING_GAP + (d === 0 && entries > 1 ? 1.9 : 0)
    const a = angle.get(s.name) ?? 0
    const rps = s.requests / seconds
    const found = order.find((o) => o.name === s.name)
    return {
      id: s.id,
      name: s.name,
      health: s.status,
      position: [Math.cos(a) * r, altitude(s.p95_ms) + 0.9, Math.sin(a) * r],
      radius: radius(rps),
      rps,
      errorRate: s.error_rate,
      p95: s.p95_ms,
      order: found?.rank ?? null,
      simulated: s.is_simulated,
    }
  })
  const index = new Map(nodes.map((n, i) => [n.name, i]))
  const links = data.links.flatMap<SceneLink>(({ caller, callee }) => {
    const from = index.get(caller)
    const to = index.get(callee)
    if (from === undefined || to === undefined) return []
    const target = nodes[to]
    // Requests are counted where they arrive, not per connection, so several callers share them.
    const particles = particlesFor(target.rps / (callers.get(callee)?.length ?? 1))
    const failed = target.errorRate ? Math.max(1, Math.round(particles * target.errorRate)) : 0
    return [
      {
        id: `${caller}>${callee}`,
        from,
        to,
        particles,
        failed: Math.min(failed, particles),
        speed: speedFor(target.p95),
        affected: nodes[from].order !== null && target.order !== null,
      },
    ]
  })
  return { nodes, links, rings }
}
