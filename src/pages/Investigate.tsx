import clsx from 'clsx'
import { GitBranch, Search } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { SectionTitle } from '../components/SectionTitle'
import { createCase, evidenceFromGraph } from '../lib/cases'
import { chains } from '../lib/constants'
import { compareTraces, exposureShare, exposureUsd, maxEdge, shortestExposurePath, terminalEdge, traceAddress, type Exposure, type TraceComparison, type TraceGraph } from '../lib/trace'
import type { ChainId } from '../lib/types'
import { formatCurrency } from '../lib/utils'

const exposureCopy: Record<Exposure, string> = {
  direct: 'Direct sanctions exposure on the root address.',
  indirect: 'Indirect exposure through a mixer or a sanctioned counterparty.',
  none: 'No sanctioned or mixer exposure in this trace.',
}

export function Investigate() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [address, setAddress] = useState(() => searchParams.get('address') ?? '')
  const [compareWith, setCompareWith] = useState('')
  const [depth, setDepth] = useState(2)
  const [chain, setChain] = useState<ChainId>('ethereum')
  const [graph, setGraph] = useState<TraceGraph | null>(null)
  const [comparison, setComparison] = useState<TraceComparison | null>(null)

  const runTrace = () => {
    if (!address.trim()) {
      toast.error('Enter an address to trace')
      return
    }
    const next = traceAddress(address, depth)
    setGraph(next)
    const other = compareWith.trim()
    setComparison(other ? compareTraces(next, traceAddress(other, depth)) : null)
  }

  const openCase = () => {
    if (!graph || graph.root !== address.trim()) {
      toast.error('Run a trace before opening a case')
      return
    }
    const created = createCase({
      title: `Trace ${graph.root.slice(0, 10)}`,
      address: graph.root,
      chain,
      notes: '',
      exposure: graph.exposure,
      evidence: evidenceFromGraph(graph),
    })
    toast.success('Case opened')
    navigate(`/cases?id=${created.id}`)
  }

  const tone = graph?.exposure === 'direct' ? 'critical' : graph?.exposure === 'indirect' ? 'watch' : 'healthy'
  const exposurePath = graph ? shortestExposurePath(graph) : []
  const pathUsd = graph ? exposureUsd(graph) : 0
  const pathShare = graph ? exposureShare(graph) : 0
  const peak = graph ? maxEdge(graph) : { amountUsd: 0, share: 0, from: '', to: '' }
  const entry = graph ? terminalEdge(graph) : { amountUsd: 0, share: 0, from: '', to: '' }
  const columns = graph
    ? Array.from({ length: graph.depth + 1 }, (_, hop) => graph.nodes.filter((node) => node.hop === hop))
    : []

  return (
    <div className="page investigate-page">
      <section className="panel">
        <SectionTitle icon={GitBranch} eyebrow="Investigations" title="Counterparty trace" />
        <div className="trace-form">
          <label>
            <span>Address</span>
            <input
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="0x..."
              spellCheck={false}
              aria-label="Address to trace"
            />
          </label>
          <label>
            <span>Compare with</span>
            <input
              value={compareWith}
              onChange={(event) => setCompareWith(event.target.value)}
              placeholder="Optional second address"
              spellCheck={false}
              aria-label="Address to compare"
            />
          </label>
          <label>
            <span>Depth</span>
            <select
              value={depth}
              onChange={(event) => setDepth(Number(event.target.value))}
              aria-label="Trace depth"
            >
              <option value={1}>1 hop</option>
              <option value={2}>2 hops</option>
              <option value={3}>3 hops</option>
            </select>
          </label>
          <label>
            <span>Chain</span>
            <select value={chain} onChange={(event) => setChain(event.target.value as ChainId)} aria-label="Case chain">
              {chains.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="primary-button" onClick={runTrace}>
            <Search size={16} aria-hidden="true" />
            Trace
          </button>
        </div>
      </section>

      {graph ? (
        <section className="panel">
          <div className={clsx('exposure-banner', graph.exposure)}>
            <div>
              <span>Exposure</span>
              <strong>{graph.exposure}</strong>
              <p>{exposureCopy[graph.exposure]}</p>
            </div>
            <span className={clsx('status-pill', tone)}>{graph.nodes.length} nodes</span>
          </div>

          {exposurePath.length > 0 ? (
            <div className="shared-block">
              <h3 className="trace-edges-title">
                Shortest exposure path · {exposurePath.length - 1} {exposurePath.length === 2 ? 'hop' : 'hops'} · {formatCurrency(pathUsd)} · {(pathShare * 100).toFixed(2)}% of traced volume
              </h3>
              {peak.amountUsd > 0 ? (
                <p className="trace-edges-title">
                  Largest transfer · {formatCurrency(peak.amountUsd)} · {(peak.share * 100).toFixed(2)}% · {peak.from} → {peak.to}
                </p>
              ) : null}
              {entry.amountUsd > 0 ? (
                <p className="trace-edges-title">
                  Entry transfer · {formatCurrency(entry.amountUsd)} · {(entry.share * 100).toFixed(2)}% of the exposure path · {entry.from} → {entry.to}
                </p>
              ) : null}
              <ul className="trace-edges">
                {exposurePath.map((node, index) => (
                  <li key={node.address}>
                    <code>{node.address}</code>
                    <span aria-hidden="true">{index < exposurePath.length - 1 ? '→' : ''}</span>
                    <strong>hop {node.hop}</strong>
                    <strong>
                      {node.kind} · {node.sanctionsStatus}
                    </strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="empty-state">No mixer or sanctions hit on this trace.</p>
          )}

          <div
            className="trace-hops"
            style={{ gridTemplateColumns: `repeat(${graph.depth + 1}, minmax(0, 1fr))` }}
          >
            {columns.map((nodes, hop) => (
              <div key={hop} className="trace-hop">
                <h3>Hop {hop}</h3>
                {nodes.map((node) => (
                  <article key={node.address} className="trace-node">
                    <strong>{node.label}</strong>
                    <code>{node.address}</code>
                    <span
                      className={clsx(
                        'status-pill',
                        node.sanctionsStatus === 'hit' ? 'critical' : node.sanctionsStatus === 'watch' ? 'watch' : 'healthy',
                      )}
                    >
                      {node.kind} · {node.sanctionsStatus}
                    </span>
                  </article>
                ))}
              </div>
            ))}
          </div>

          <h3 className="trace-edges-title">Edges</h3>
          <ul className="trace-edges">
            {graph.edges.map((edge) => (
              <li key={`${edge.from}-${edge.to}`}>
                <code>{edge.from}</code>
                <span aria-hidden="true">→</span>
                <code>{edge.to}</code>
                <strong>
                  {formatCurrency(edge.amountUsd)} {edge.asset}
                </strong>
              </li>
            ))}
          </ul>

          {comparison ? (
            <div className="shared-block">
              <h3 className="trace-edges-title">
                Shared counterparties ({comparison.shared.length})
              </h3>
              <p className="empty-state">
                {comparison.onlyLeft} only in the first trace · {comparison.onlyRight} only in the second
              </p>
              {comparison.shared.length > 0 ? (
                <ul className="trace-edges">
                  {comparison.shared.map((node) => (
                    <li key={node.address}>
                      <code>{node.address}</code>
                      <strong>
                        hop {node.hop} · {node.kind}
                      </strong>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty-state">No shared addresses at this depth.</p>
              )}
            </div>
          ) : null}

          <div className="case-actions">
            <button type="button" className="primary-button" onClick={openCase}>
              Open case
            </button>
          </div>
        </section>
      ) : (
        <p className="empty-state">Run a trace to map counterparties hop by hop.</p>
      )}
    </div>
  )
}
