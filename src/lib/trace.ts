import { screenAddress, type SanctionStatus } from './sanctions'
import { hashText } from './utils'

export const ENTITY_KINDS = ['wallet', 'exchange', 'mixer', 'bridge', 'treasury'] as const

export type EntityKind = (typeof ENTITY_KINDS)[number]
export type Exposure = 'direct' | 'indirect' | 'none'

export interface TraceNode {
  address: string
  hop: number
  kind: EntityKind
  label: string
  sanctionsStatus: SanctionStatus
}

export interface TraceEdge {
  from: string
  to: string
  amountUsd: number
  asset: 'USDC'
}

export interface TraceGraph {
  root: string
  depth: number
  exposure: Exposure
  nodes: TraceNode[]
  edges: TraceEdge[]
}

export interface TraceComparison {
  shared: TraceNode[]
  onlyLeft: number
  onlyRight: number
}

function isExposureStop(node: TraceNode, isRoot: boolean) {
  if (isRoot) return node.sanctionsStatus === 'hit'
  return node.kind === 'mixer' || node.sanctionsStatus === 'hit'
}

/** Shortest path from the root to a sanctions hit, or to a later mixer. Empty when nothing qualifies. */
export function shortestExposurePath(graph: TraceGraph): TraceNode[] {
  if (graph.nodes.length === 0) return []
  const byAddress = new Map(graph.nodes.map((node) => [node.address.toLowerCase(), node]))
  const root = byAddress.get(graph.root.toLowerCase()) ?? graph.nodes[0]
  if (!root) return []
  if (isExposureStop(root, true)) return [root]

  const children = new Map<string, string[]>()
  for (const edge of graph.edges) {
    const key = edge.from.toLowerCase()
    const list = children.get(key) ?? []
    list.push(edge.to)
    children.set(key, list)
  }

  const queue: TraceNode[][] = [[root]]
  const seen = new Set<string>([root.address.toLowerCase()])
  while (queue.length > 0) {
    const path = queue.shift()
    if (!path) break
    const tail = path[path.length - 1]
    if (!tail) break
    for (const nextAddress of children.get(tail.address.toLowerCase()) ?? []) {
      const key = nextAddress.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const node = byAddress.get(key)
      if (!node) continue
      const nextPath = [...path, node]
      if (isExposureStop(node, false)) return nextPath
      queue.push(nextPath)
    }
  }
  return []
}

/** Sum of transfer amounts along the shortest exposure path. A root-only hit is 0. */
export function exposureUsd(graph: TraceGraph): number {
  const path = shortestExposurePath(graph)
  if (path.length < 2) return 0
  let total = 0
  for (let index = 0; index < path.length - 1; index += 1) {
    const from = path[index]?.address.toLowerCase()
    const to = path[index + 1]?.address.toLowerCase()
    const edge = graph.edges.find((item) => item.from.toLowerCase() === from && item.to.toLowerCase() === to)
    if (edge) total += edge.amountUsd
  }
  return total
}

/** Sum of every edge in the trace, not only the exposure path. */
export function traceUsd(graph: TraceGraph): number {
  return graph.edges.reduce((total, edge) => total + edge.amountUsd, 0)
}

/**
 * `part / total` rounded to 4 decimals, half away from zero.
 * Matches the Python stub. Zero when either side is not positive.
 */
export function roundShare(part: number, total: number): number {
  if (total <= 0 || part <= 0) return 0
  const scaled = Math.floor((part * 10000 + Math.floor(total / 2)) / total)
  return scaled / 10000
}

/**
 * Exposure dollars divided by traced volume, rounded to 4 decimals.
 * A root-only hit, an empty path, or a zero-volume trace is 0.
 */
export function exposureShare(graph: TraceGraph): number {
  return roundShare(exposureUsd(graph), traceUsd(graph))
}

export interface MaxEdge {
  amountUsd: number
  share: number
  from: string
  to: string
}

/** Largest single transfer in the trace. The first edge wins a tie. Empty when there are no edges. */
export function maxEdge(graph: TraceGraph): MaxEdge {
  const traced = traceUsd(graph)
  let best: TraceEdge | undefined
  for (const edge of graph.edges) {
    if (!best || edge.amountUsd > best.amountUsd) best = edge
  }
  if (!best) return { amountUsd: 0, share: 0, from: '', to: '' }
  return {
    amountUsd: best.amountUsd,
    share: roundShare(best.amountUsd, traced),
    from: best.from,
    to: best.to,
  }
}

/**
 * Last transfer on the shortest exposure path: the hop into the mixer or sanctions hit.
 * Share is of path dollars, not traced volume. A direct hit or an empty path is zero.
 */
export function terminalEdge(graph: TraceGraph): MaxEdge {
  const path = shortestExposurePath(graph)
  if (path.length < 2) return { amountUsd: 0, share: 0, from: '', to: '' }
  const fromNode = path[path.length - 2]
  const toNode = path[path.length - 1]
  if (!fromNode || !toNode) return { amountUsd: 0, share: 0, from: '', to: '' }
  const edge = graph.edges.find(
    (item) =>
      item.from.toLowerCase() === fromNode.address.toLowerCase() &&
      item.to.toLowerCase() === toNode.address.toLowerCase(),
  )
  const amountUsd = edge?.amountUsd ?? 0
  return {
    amountUsd,
    share: roundShare(amountUsd, exposureUsd(graph)),
    from: edge?.from ?? fromNode.address,
    to: edge?.to ?? toNode.address,
  }
}

export interface ExposureSweepRow {
  address: string
  label: string
  exposure: Exposure
  hops: number
  exposureUsd: number
  exposureShare: number
  maxEdgeUsd: number
  maxEdgeShare: number
  terminalUsd: number
  terminalShare: number
  path: string[]
}

const exposureRank: Record<Exposure, number> = { direct: 0, indirect: 1, none: 2 }

/** Trace every wallet at depth 2. Direct exposure ranks first, then fewer hops, then larger path dollars. */
export function sweepWatchlist(entries: Array<{ address: string; label?: string }>): ExposureSweepRow[] {
  return entries
    .map((entry) => {
      const graph = traceAddress(entry.address, 2)
      const path = shortestExposurePath(graph)
      const peak = maxEdge(graph)
      const entryEdge = terminalEdge(graph)
      return {
        address: entry.address,
        label: entry.label?.trim() || entry.address,
        exposure: graph.exposure,
        hops: path.length > 0 ? path.length - 1 : 0,
        exposureUsd: exposureUsd(graph),
        exposureShare: exposureShare(graph),
        maxEdgeUsd: peak.amountUsd,
        maxEdgeShare: peak.share,
        terminalUsd: entryEdge.amountUsd,
        terminalShare: entryEdge.share,
        path: path.map((node) => node.address),
      }
    })
    .sort((left, right) => {
      const byExposure = exposureRank[left.exposure] - exposureRank[right.exposure]
      if (byExposure !== 0) return byExposure
      if (left.exposure !== 'none' && left.hops !== right.hops) return left.hops - right.hops
      if (left.exposure !== 'none' && left.exposureUsd !== right.exposureUsd) return right.exposureUsd - left.exposureUsd
      return left.address.toLowerCase().localeCompare(right.address.toLowerCase())
    })
}

export function compareTraces(left: TraceGraph, right: TraceGraph): TraceComparison {
  const rightKeys = new Set(right.nodes.map((node) => node.address.toLowerCase()))
  const shared = left.nodes.filter((node) => rightKeys.has(node.address.toLowerCase()))
  const sharedKeys = new Set(shared.map((node) => node.address.toLowerCase()))
  return {
    shared,
    onlyLeft: left.nodes.filter((node) => !sharedKeys.has(node.address.toLowerCase())).length,
    onlyRight: right.nodes.filter((node) => !sharedKeys.has(node.address.toLowerCase())).length,
  }
}

export function childAddress(parent: string, hop: number, slot: number) {
  let hash = hashText(`${parent.trim().toLowerCase()}|${hop}|${slot}`)
  let body = ''
  for (let index = 0; index < 5; index += 1) {
    hash = (hash * 33 + hop * 17 + slot + index) % 1000003
    body += hash.toString(16).padStart(8, '0')
  }
  return `0x${body.slice(0, 40)}`
}

function clampDepth(depth: number) {
  if (!Number.isFinite(depth)) return 2
  const whole = Math.trunc(depth)
  if (whole < 1) return 1
  if (whole > 3) return 3
  return whole
}

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

export function traceAddress(root: string, depth = 2): TraceGraph {
  const normalized = root.trim()
  const clamped = clampDepth(depth)
  const nodes: TraceNode[] = []
  const edges: TraceEdge[] = []
  const seen = new Set<string>()
  const queue: { address: string; hop: number }[] = [{ address: normalized, hop: 0 }]
  seen.add(normalized.toLowerCase())

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) break
    const screening = screenAddress(current.address)
    const kind = ENTITY_KINDS[hashText(current.address.toLowerCase()) % ENTITY_KINDS.length]
    nodes.push({
      address: current.address,
      hop: current.hop,
      kind,
      label: `${kind} ${shortAddress(current.address)}`,
      sanctionsStatus: screening.status,
    })

    if (current.hop >= clamped) continue

    for (const slot of [0, 1]) {
      const child = childAddress(current.address, current.hop + 1, slot)
      if (seen.has(child.toLowerCase())) continue
      seen.add(child.toLowerCase())
      edges.push({
        from: current.address,
        to: child,
        amountUsd: 100 + (hashText(`${current.address}|${child}`) % 9000),
        asset: 'USDC',
      })
      queue.push({ address: child, hop: current.hop + 1 })
    }
  }

  const rootStatus = nodes[0]?.sanctionsStatus
  let exposure: Exposure = 'none'
  if (rootStatus === 'hit') {
    exposure = 'direct'
  } else if (nodes.slice(1).some((node) => node.kind === 'mixer' || node.sanctionsStatus === 'hit')) {
    exposure = 'indirect'
  }

  return {
    root: normalized,
    depth: clamped,
    exposure,
    nodes,
    edges,
  }
}
