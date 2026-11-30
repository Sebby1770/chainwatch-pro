import clsx from 'clsx'
import { Download, FolderOpen, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { SectionTitle } from '../components/SectionTitle'
import { caseToGraph, deleteCase, listCases, updateCase, type CaseStatus, type InvestigationCase } from '../lib/cases'
import { compareTraces, exposureShare, exposureUsd, maxEdge, shortestExposurePath, terminalEdge } from '../lib/trace'
import { formatCurrency, formatTimeAgo } from '../lib/utils'

const statuses: CaseStatus[] = ['open', 'review', 'closed']

export function Cases() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [cases, setCases] = useState<InvestigationCase[]>(() => listCases())
  const [draft, setDraft] = useState<{ id: string; notes: string } | null>(null)
  const [compareId, setCompareId] = useState('')
  const requestedId = searchParams.get('id')
  const selected = cases.find((item) => item.id === requestedId) ?? cases[0] ?? null
  const notes = selected && draft?.id === selected.id ? draft.notes : (selected?.notes ?? '')
  const evidenceGraph = selected?.evidence ? caseToGraph(selected) : null
  const exposurePath =
    selected?.evidence?.exposurePath ??
    (evidenceGraph ? shortestExposurePath(evidenceGraph).map((node) => node.address) : [])
  const pathUsd = selected?.evidence?.exposureUsd ?? (evidenceGraph ? exposureUsd(evidenceGraph) : 0)
  const pathShare = selected?.evidence?.exposureShare ?? (evidenceGraph ? exposureShare(evidenceGraph) : 0)
  const storedPeak = selected?.evidence
  const peak = storedPeak?.maxEdgeUsd != null
    ? {
        amountUsd: storedPeak.maxEdgeUsd,
        share: storedPeak.maxEdgeShare ?? 0,
        from: storedPeak.maxEdgeFrom ?? '',
        to: storedPeak.maxEdgeTo ?? '',
      }
    : evidenceGraph
      ? maxEdge(evidenceGraph)
      : { amountUsd: 0, share: 0, from: '', to: '' }
  const entry = storedPeak?.terminalUsd != null
    ? {
        amountUsd: storedPeak.terminalUsd,
        share: storedPeak.terminalShare ?? 0,
        from: storedPeak.terminalFrom ?? '',
        to: storedPeak.terminalTo ?? '',
      }
    : evidenceGraph
      ? terminalEdge(evidenceGraph)
      : { amountUsd: 0, share: 0, from: '', to: '' }
  const selectedGraph = selected ? caseToGraph(selected) : null
  const compareTarget = cases.find((item) => item.id === compareId) ?? null
  const compareGraph = compareTarget ? caseToGraph(compareTarget) : null
  const comparison = selectedGraph && compareGraph ? compareTraces(selectedGraph, compareGraph) : null

  const refresh = (nextId?: string) => {
    const next = listCases()
    setCases(next)
    if (nextId) setSearchParams({ id: nextId })
    else if (next.length === 0) setSearchParams({})
  }

  const saveNotes = () => {
    if (!selected) return
    updateCase(selected.id, { notes })
    refresh(selected.id)
    toast.success('Case saved')
  }

  const changeStatus = (status: CaseStatus) => {
    if (!selected) return
    updateCase(selected.id, { status })
    refresh(selected.id)
  }

  const remove = () => {
    if (!selected) return
    deleteCase(selected.id)
    const next = listCases()
    setCases(next)
    if (next[0]) setSearchParams({ id: next[0].id })
    else setSearchParams({})
    toast.success('Case deleted')
  }

  const download = () => {
    if (!selected) return
    const payload = { ...selected, notes }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `chainwatch-case-${selected.id}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="page cases-page">
      <section className="panel">
        <SectionTitle icon={FolderOpen} eyebrow="Investigations" title="Case files" />
        {cases.length === 0 ? (
          <p className="empty-state">
            No investigation cases yet. Trace an address on <Link to="/investigate">Investigate</Link> and open a case.
          </p>
        ) : (
          <div className="cases-layout">
            <div className="case-list">
              {cases.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={clsx('case-row', { active: item.id === selected?.id })}
                  onClick={() => setSearchParams({ id: item.id })}
                >
                  <strong>{item.title}</strong>
                  <code>{item.address}</code>
                  <small>
                    {item.status} · {item.exposure} · {formatTimeAgo(item.updatedAt)}
                  </small>
                </button>
              ))}
            </div>

            {selected ? (
              <div className="case-editor">
                <div className="case-editor-head">
                  <div>
                    <h3>{selected.title}</h3>
                    <p>
                      {selected.chain} · {selected.address}
                    </p>
                  </div>
                  <span
                    className={clsx(
                      'status-pill',
                      selected.exposure === 'direct' ? 'critical' : selected.exposure === 'indirect' ? 'watch' : 'healthy',
                    )}
                  >
                    {selected.exposure}
                  </span>
                </div>
                <label>
                  <span>Status</span>
                  <select value={selected.status} onChange={(event) => changeStatus(event.target.value as CaseStatus)}>
                    {statuses.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </label>
                {selected.evidence ? (
                  <div className="shared-block">
                    <h3 className="trace-edges-title">
                      Saved trace · {selected.evidence.nodes.length} nodes · depth {selected.evidence.depth}
                    </h3>
                    <h3 className="trace-edges-title">
                      Exposure path · {formatCurrency(pathUsd)} · {(pathShare * 100).toFixed(2)}% of traced volume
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
                    {exposurePath.length > 0 ? (
                      <ul className="trace-edges">
                        {exposurePath.map((address, index) => {
                          const node = selected.evidence?.nodes.find(
                            (item) => item.address.toLowerCase() === address.toLowerCase(),
                          )
                          return (
                            <li key={address}>
                              <code>{address}</code>
                              <span aria-hidden="true">{index < exposurePath.length - 1 ? '→' : ''}</span>
                              <strong>{node ? `hop ${node.hop}` : 'path'}</strong>
                              <strong>{node ? `${node.kind} · ${node.sanctionsStatus}` : ''}</strong>
                            </li>
                          )
                        })}
                      </ul>
                    ) : (
                      <p className="empty-state">No mixer or sanctions hit in the saved trace.</p>
                    )}
                    <ul className="trace-edges">
                      {selected.evidence.nodes.map((node) => (
                        <li key={node.address}>
                          <code>{node.address}</code>
                          <strong>
                            hop {node.hop} · {node.kind} · {node.sanctionsStatus}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="empty-state">This case has no saved trace. Open a new one from Investigate.</p>
                )}
                <label>
                  <span>Compare with</span>
                  <select
                    value={compareId}
                    onChange={(event) => setCompareId(event.target.value)}
                    aria-label="Case to compare"
                  >
                    <option value="">None</option>
                    {cases
                      .filter((item) => item.id !== selected.id)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title}
                        </option>
                      ))}
                  </select>
                </label>
                {comparison ? (
                  <p className="empty-state">
                    {comparison.shared.length} shared addresses · {comparison.onlyLeft} only here · {comparison.onlyRight} only in the other case
                  </p>
                ) : null}
                <label>
                  <span>Notes</span>
                  <textarea
                    value={notes}
                    onChange={(event) => setDraft({ id: selected.id, notes: event.target.value })}
                    aria-label="Case notes"
                  />
                </label>
                <div className="case-actions">
                  <button type="button" className="primary-button" onClick={saveNotes}>
                    Save notes
                  </button>
                  <button type="button" className="secondary-button" onClick={download}>
                    <Download size={16} aria-hidden="true" />
                    Download JSON
                  </button>
                  <button type="button" className="icon-button" onClick={remove} aria-label="Delete case">
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  )
}
