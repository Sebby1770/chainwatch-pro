import { describe, expect, it } from 'vitest'
import { childAddress, compareTraces, traceAddress } from './trace'
import { hashText } from './utils'

const LOCKED_CHILD = '0x000a4b4e0004035e000a5d1900064e8b0009c299'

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
