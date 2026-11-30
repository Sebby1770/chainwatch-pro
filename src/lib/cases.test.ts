import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCase, deleteCase, evidenceFromGraph, listCases, updateCase } from './cases'
import { exposureShare, exposureUsd, maxEdge, shortestExposurePath, terminalEdge, traceAddress, traceUsd } from './trace'

describe('investigation cases', () => {
  beforeEach(() => {
    localStorage.clear()
    let now = 1_700_000_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 1000
      return now
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('creates, updates notes, sorts by updatedAt, and deletes', () => {
    const older = createCase({
      title: 'Older',
      address: '0xabc',
      chain: 'ethereum',
      notes: '',
      exposure: 'none',
    })
    const newer = createCase({
      title: 'Newer',
      address: '0xdef',
      chain: 'base',
      exposure: 'indirect',
    })

    expect(listCases().map((item) => item.id)).toEqual([newer.id, older.id])

    const updated = updateCase(older.id, { notes: 'followed the mixer hop' })
    expect(updated?.notes).toBe('followed the mixer hop')
    expect(listCases()[0]).toMatchObject({ id: older.id, notes: 'followed the mixer hop' })

    deleteCase(older.id)
    expect(listCases().map((item) => item.id)).toEqual([newer.id])
    deleteCase(newer.id)
    expect(listCases()).toEqual([])
  })

  it('stores the trace graph as case evidence', () => {
    const graph = traceAddress('0xabc', 1)
    const created = createCase({
      title: 'With graph',
      address: graph.root,
      chain: 'ethereum',
      exposure: graph.exposure,
      evidence: evidenceFromGraph(graph),
    })
    expect(listCases()[0]?.evidence?.nodes).toEqual(created.evidence?.nodes)
    expect(created.evidence?.nodes).toHaveLength(graph.nodes.length)
    expect(created.evidence?.edges[0]).toMatchObject({ from: '0xabc', amountUsd: graph.edges[0]?.amountUsd })
    expect(created.evidence?.exposurePath).toEqual(shortestExposurePath(graph).map((node) => node.address))
    expect(created.evidence?.exposureUsd).toBe(exposureUsd(graph))
    expect(created.evidence?.traceUsd).toBe(traceUsd(graph))
    expect(created.evidence?.exposureShare).toBe(exposureShare(graph))
    expect(created.evidence?.maxEdgeUsd).toBe(maxEdge(graph).amountUsd)
    expect(created.evidence?.maxEdgeShare).toBe(maxEdge(graph).share)
    expect(created.evidence?.maxEdgeFrom).toBe(maxEdge(graph).from)
    expect(created.evidence?.maxEdgeTo).toBe(maxEdge(graph).to)
    expect(created.evidence?.terminalUsd).toBe(terminalEdge(graph).amountUsd)
    expect(created.evidence?.terminalShare).toBe(terminalEdge(graph).share)
    expect(created.evidence?.terminalFrom).toBe(terminalEdge(graph).from)
    expect(created.evidence?.terminalTo).toBe(terminalEdge(graph).to)
  })

  it('returns an empty list when stored JSON is corrupt', () => {
    localStorage.setItem('chainwatch.cases.v1', '{not json')
    expect(listCases()).toEqual([])
    localStorage.setItem('chainwatch.cases.v1', '{"id":"nope"}')
    expect(listCases()).toEqual([])
  })
})
