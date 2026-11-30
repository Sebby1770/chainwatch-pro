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
