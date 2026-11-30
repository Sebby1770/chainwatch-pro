import { describe, expect, it } from 'vitest'
import { childAddress, compareTraces, exposureShare, exposureUsd, maxEdge, shortestExposurePath, sweepWatchlist, terminalEdge, traceAddress, traceUsd, type TraceGraph, type TraceNode } from './trace'
import { hashText } from './utils'

const LOCKED_CHILD = '0x000a4b4e0004035e000a5d1900064e8b0009c299'
const LOCKED_EXPOSURE_PATH = [
  '0xabc',
  LOCKED_CHILD,
  '0x00013ec1000a927e000d30a00008057100054d44',
]
const LOCKED_EXPOSURE_USD = 7605
const LOCKED_EXPOSURE_SHARE = 2377 / 10000
const LOCKED_MAX_EDGE_USD = 8898
const LOCKED_MAX_EDGE_SHARE = 2781 / 10000
const LOCKED_MAX_EDGE_FROM = '0x000a4b70000407c1000aeddd0009b58d000f3a07'
const LOCKED_MAX_EDGE_TO = '0x0002b8ec000d8b40000471cd0009573700031101'
const LOCKED_TERMINAL_USD = 2546
const LOCKED_TERMINAL_SHARE = 3348 / 10000
const LOCKED_TERMINAL_FROM = LOCKED_CHILD
const LOCKED_TERMINAL_TO = '0x00013ec1000a927e000d30a00008057100054d44'

describe('traceAddress', () => {
  it('is stable for 0xabc at depth 2', () => {
    const first = traceAddress('0xabc', 2)
    const second = traceAddress('0xabc', 2)
    expect(first).toEqual(second)
    expect(['direct', 'indirect', 'none']).toContain(first.exposure)
    expect(first.exposure).toBe('indirect')
  })

  it('clamps depth to 1..3 and trims the root', () => {
    expect(traceAddress('0xabc').depth).toBe(2)
    expect(traceAddress('0xabc', 0).depth).toBe(1)
    expect(traceAddress('0xabc', 9).depth).toBe(3)
    expect(traceAddress('0xabc', Number.NaN).depth).toBe(2)
    expect(traceAddress('  0xabc  ', 1).root).toBe('0xabc')
  })

  it('builds 1 + 2 + 4 nodes at depth 2 unless an address collides', () => {
    const graph = traceAddress('0xabc', 2)
    const byHop = [0, 1, 2].map((hop) => graph.nodes.filter((node) => node.hop === hop).length)
    const fullTree = byHop[0] === 1 && byHop[1] === 2 && byHop[2] === 4
    if (fullTree) {
      expect(graph.nodes).toHaveLength(7)
    } else {
      expect(graph.nodes.length).toBeLessThanOrEqual(7)
    }
    expect(graph.edges).toHaveLength(graph.nodes.length - 1)
  })

  it('locks the hop 1 slot 0 child of 0xabc', () => {
    const computed = childAddress('0xabc', 1, 0)
    expect(hashText('0xabc')).toBe(694247)
    expect(computed).toBe(LOCKED_CHILD)
    const graph = traceAddress('0xabc', 2)
    expect(graph.nodes.find((node) => node.hop === 1)?.address).toBe(computed)
    expect(graph.edges[0]).toMatchObject({
      from: '0xabc',
      to: LOCKED_CHILD,
      amountUsd: 5059,
      asset: 'USDC',
    })
  })

  it('compares two traces by shared addresses', () => {
    const shallow = traceAddress('0xabc', 1)
    const deep = traceAddress('0xabc', 2)
    const other = traceAddress('0xdef', 1)
    const sameRoot = compareTraces(shallow, deep)
    expect(sameRoot.shared.map((node) => node.address)).toEqual(shallow.nodes.map((node) => node.address))
    expect(sameRoot.onlyLeft).toBe(0)
    expect(sameRoot.onlyRight).toBe(deep.nodes.length - shallow.nodes.length)
    const disjoint = compareTraces(shallow, other)
    expect(disjoint.shared).toEqual([])
    expect(disjoint.onlyLeft).toBe(shallow.nodes.length)
    expect(disjoint.onlyRight).toBe(other.nodes.length)
  })
})

function node(address: string, hop: number, kind: TraceNode['kind'], sanctionsStatus: TraceNode['sanctionsStatus']): TraceNode {
  return { address, hop, kind, label: kind, sanctionsStatus }
}

function graph(nodes: TraceNode[], edges: TraceGraph['edges'], exposure: TraceGraph['exposure'] = 'none'): TraceGraph {
  return { root: nodes[0]?.address ?? '', depth: 2, exposure, nodes, edges }
}

describe('shortestExposurePath', () => {
  it('returns empty when nothing is a mixer or a sanctions hit', () => {
    const clean = graph(
      [node('0xroot', 0, 'wallet', 'clear'), node('0xchild', 1, 'exchange', 'watch')],
      [{ from: '0xroot', to: '0xchild', amountUsd: 1, asset: 'USDC' }],
    )
    expect(shortestExposurePath(clean)).toEqual([])
    expect(exposureUsd(clean)).toBe(0)
    expect(exposureShare(clean)).toBe(0)
    expect(maxEdge(clean)).toEqual({ amountUsd: 1, share: 1, from: '0xroot', to: '0xchild' })
    expect(terminalEdge(clean)).toEqual({ amountUsd: 0, share: 0, from: '', to: '' })
  })

  it('stops on a sanctioned root and prefers the nearer mixer', () => {
    const direct = graph([node('0xroot', 0, 'mixer', 'hit')], [], 'direct')
    expect(shortestExposurePath(direct).map((item) => item.address)).toEqual(['0xroot'])
    expect(exposureUsd(direct)).toBe(0)
    expect(exposureShare(direct)).toBe(0)
    expect(maxEdge(direct)).toEqual({ amountUsd: 0, share: 0, from: '', to: '' })
    expect(terminalEdge(direct)).toEqual({ amountUsd: 0, share: 0, from: '', to: '' })

    const nearer = graph(
      [
        node('0xroot', 0, 'wallet', 'clear'),
        node('0xmix', 1, 'mixer', 'clear'),
        node('0xfar', 2, 'wallet', 'hit'),
      ],
      [
        { from: '0xroot', to: '0xmix', amountUsd: 1, asset: 'USDC' },
        { from: '0xmix', to: '0xfar', amountUsd: 2, asset: 'USDC' },
      ],
      'indirect',
    )
    expect(shortestExposurePath(nearer).map((item) => item.address)).toEqual(['0xroot', '0xmix'])
    expect(exposureUsd(nearer)).toBe(1)
    expect(traceUsd(nearer)).toBe(3)
    expect(exposureShare(nearer)).toBe(3333 / 10000)
    expect(maxEdge(nearer)).toEqual({ amountUsd: 2, share: 6667 / 10000, from: '0xmix', to: '0xfar' })
    expect(terminalEdge(nearer)).toEqual({ amountUsd: 1, share: 1, from: '0xroot', to: '0xmix' })
    const cased = graph(
      [node('0xroot', 0, 'wallet', 'clear'), node('0xmix', 1, 'mixer', 'clear')],
      [{ from: '0xRoot', to: '0xMix', amountUsd: 4, asset: 'USDC' }],
      'indirect',
    )
    expect(terminalEdge(cased)).toEqual({ amountUsd: 4, share: 1, from: '0xRoot', to: '0xMix' })
    const missing = graph(
      [node('0xroot', 0, 'wallet', 'clear'), node('0xmix', 1, 'mixer', 'hit')],
      [{ from: '0xroot', to: '0xmix', amountUsd: 0, asset: 'USDC' }],
      'indirect',
    )
    expect(terminalEdge(missing)).toEqual({ amountUsd: 0, share: 0, from: '0xroot', to: '0xmix' })
    const tied = graph(
      [node('a', 0, 'wallet', 'clear'), node('b', 1, 'exchange', 'clear'), node('c', 1, 'exchange', 'clear')],
      [
        { from: 'a', to: 'b', amountUsd: 5, asset: 'USDC' },
        { from: 'a', to: 'c', amountUsd: 5, asset: 'USDC' },
      ],
    )
    expect(maxEdge(tied).to).toBe('b')
  })

  it('locks the path for 0xabc at depth 2', () => {
    const traced = traceAddress('0xabc', 2)
    const path = shortestExposurePath(traced)
    expect(path.map((item) => item.address)).toEqual(LOCKED_EXPOSURE_PATH)
    expect(path[0]?.address).toBe('0xabc')
    expect(path.length).toBeGreaterThan(1)
    const terminal = path[path.length - 1]
    expect(terminal?.kind === 'mixer' || terminal?.sanctionsStatus === 'hit').toBe(true)
    for (const earlier of path.slice(1, -1)) {
      expect(earlier.kind === 'mixer' || earlier.sanctionsStatus === 'hit').toBe(false)
    }
    expect(traced.exposure).toBe('indirect')
    expect(exposureUsd(traced)).toBe(LOCKED_EXPOSURE_USD)
    expect(traceUsd(traced)).toBeGreaterThan(LOCKED_EXPOSURE_USD)
    expect(exposureShare(traced)).toBe(LOCKED_EXPOSURE_SHARE)
    expect(maxEdge(traced)).toEqual({
      amountUsd: LOCKED_MAX_EDGE_USD,
      share: LOCKED_MAX_EDGE_SHARE,
      from: LOCKED_MAX_EDGE_FROM,
      to: LOCKED_MAX_EDGE_TO,
    })
    expect(terminalEdge(traced)).toEqual({
      amountUsd: LOCKED_TERMINAL_USD,
      share: LOCKED_TERMINAL_SHARE,
      from: LOCKED_TERMINAL_FROM,
      to: LOCKED_TERMINAL_TO,
    })
    const abc = sweepWatchlist([{ address: '0xabc', label: 'abc' }])[0]
    expect(abc?.terminalUsd).toBe(LOCKED_TERMINAL_USD)
    expect(abc?.terminalShare).toBe(LOCKED_TERMINAL_SHARE)
  })

  it('ranks a watchlist sweep by exposure and keeps the same path', () => {
    const rows = sweepWatchlist([
      { address: '0xabc', label: 'abc' },
      { address: '0xdef', label: 'def' },
    ])
    expect(rows.map((row) => row.address).sort()).toEqual(['0xabc', '0xdef'])
    const rank = { direct: 0, indirect: 1, none: 2 } as const
    expect(rank[rows[0].exposure]).toBeLessThanOrEqual(rank[rows[1].exposure])
    const abc = rows.find((row) => row.address === '0xabc')
    expect(abc?.path).toEqual(shortestExposurePath(traceAddress('0xabc', 2)).map((item) => item.address))
    expect(abc?.hops).toBe((abc?.path.length ?? 0) > 0 ? (abc?.path.length ?? 1) - 1 : 0)
    expect(sweepWatchlist(rows)).toEqual(sweepWatchlist([
      { address: '0xdef', label: 'def' },
      { address: '0xabc', label: 'abc' },
    ]))
  })
})
