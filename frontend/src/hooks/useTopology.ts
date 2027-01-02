import type { Topology } from '../types'
import { useProject } from './useData'
import { useRange } from './useRange'

const NOW_MINUTES = 2

/** The services as they are now, or over the chosen period when someone looks into the past. */
export function useTopology() {
  const range = useRange()
  const query = useProject<Topology>('metrics', 'services/topology', {}, { ranged: true, every: 10_000, last: NOW_MINUTES })
  const seconds = range.fixed ? Math.max(1, (Date.parse(range.fixed.to) - Date.parse(range.fixed.from)) / 1000) : NOW_MINUTES * 60
  return { query, seconds, live: !range.fixed }
}
