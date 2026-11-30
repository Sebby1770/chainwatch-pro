import { exposureShare, exposureUsd, maxEdge, shortestExposurePath, terminalEdge, traceUsd, type Exposure, type TraceEdge, type TraceGraph, type TraceNode } from './trace'

export type CaseStatus = 'open' | 'review' | 'closed'

export interface CaseEvidence {
  depth: number
  exposure: Exposure
  nodes: Array<Pick<TraceNode, 'address' | 'hop' | 'kind' | 'sanctionsStatus'>>
  edges: Array<Pick<TraceEdge, 'from' | 'to' | 'amountUsd'>>
  exposurePath?: string[]
  exposureUsd?: number
  traceUsd?: number
  exposureShare?: number
  maxEdgeUsd?: number
  maxEdgeShare?: number
  maxEdgeFrom?: string
  maxEdgeTo?: string
  terminalUsd?: number
  terminalShare?: number
  terminalFrom?: string
  terminalTo?: string
}

export interface InvestigationCase {
  id: string
  title: string
  address: string
  chain: string
  status: CaseStatus
  notes: string
  exposure: Exposure
  evidence?: CaseEvidence
  createdAt: number
  updatedAt: number
}

export function evidenceFromGraph(graph: TraceGraph): CaseEvidence {
  const peak = maxEdge(graph)
  const entry = terminalEdge(graph)
  return {
    depth: graph.depth,
    exposure: graph.exposure,
    nodes: graph.nodes.map(({ address, hop, kind, sanctionsStatus }) => ({
      address,
      hop,
      kind,
      sanctionsStatus,
    })),
    edges: graph.edges.map(({ from, to, amountUsd }) => ({ from, to, amountUsd })),
    exposurePath: shortestExposurePath(graph).map((node) => node.address),
    exposureUsd: exposureUsd(graph),
    traceUsd: traceUsd(graph),
    exposureShare: exposureShare(graph),
    maxEdgeUsd: peak.amountUsd,
    maxEdgeShare: peak.share,
    maxEdgeFrom: peak.from,
    maxEdgeTo: peak.to,
    terminalUsd: entry.amountUsd,
    terminalShare: entry.share,
    terminalFrom: entry.from,
    terminalTo: entry.to,
  }
}

export function caseToGraph(item: InvestigationCase): TraceGraph | null {
  if (!item.evidence) return null
  return {
    root: item.address,
    depth: item.evidence.depth,
    exposure: item.evidence.exposure,
    nodes: item.evidence.nodes.map((node) => ({ ...node, label: node.kind })),
    edges: item.evidence.edges.map((edge) => ({ ...edge, asset: 'USDC' })),
  }
}

const STORAGE_KEY = 'chainwatch.cases.v1'

function readCases(): InvestigationCase[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as InvestigationCase[]
  } catch {
    return []
  }
}

function writeCases(cases: InvestigationCase[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cases))
}

export function listCases() {
  return readCases().sort((left, right) => right.updatedAt - left.updatedAt)
}

export function createCase(input: {
  title: string
  address: string
  chain: string
  notes?: string
  exposure: Exposure
  evidence?: CaseEvidence
  status?: CaseStatus
}) {
  const now = Date.now()
  const item: InvestigationCase = {
    id: crypto.randomUUID(),
    title: input.title,
    address: input.address,
    chain: input.chain,
    status: input.status ?? 'open',
    notes: input.notes ?? '',
    exposure: input.exposure,
    ...(input.evidence ? { evidence: input.evidence } : {}),
    createdAt: now,
    updatedAt: now,
  }
  writeCases([item, ...listCases()])
  return item
}

export function updateCase(
  id: string,
  patch: Partial<Pick<InvestigationCase, 'title' | 'address' | 'chain' | 'status' | 'notes' | 'exposure' | 'evidence'>>,
) {
  const cases = listCases()
  const index = cases.findIndex((item) => item.id === id)
  if (index === -1) return null
  const current = cases[index]
  const updated: InvestigationCase = {
    ...current,
    ...patch,
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: Date.now(),
  }
  cases[index] = updated
  writeCases(cases)
  return updated
}

export function deleteCase(id: string) {
  writeCases(listCases().filter((item) => item.id !== id))
}
