import clsx from 'clsx'
import { Play, Terminal } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { SectionTitle } from '../components/SectionTitle'
import { useUsageCounters } from '../hooks/useUsageCounters'
import { API_ENDPOINTS } from '../lib/constants'
import { batchScanWallets } from '../lib/batchScan'
import { scanContract } from '../lib/contractScan'
import { screenAddress } from '../lib/sanctions'
import { compareTraces, exposureShare, exposureUsd, maxEdge, shortestExposurePath, terminalEdge, traceAddress, traceUsd } from '../lib/trace'
import { VAULT_CATALOG, vaultToApiPayload } from '../lib/vaults'
import { hashText, clamp } from '../lib/utils'

function mockResponse(endpointId: string, body: Record<string, unknown> | null) {
  if (endpointId === 'health') {
    return { status: 'ok', version: '6.6.0', timestamp: new Date().toISOString() }
  }

  if (endpointId === 'usage') {
    return {
      period: '30d',
      api_calls: 1240,
      wallet_scans: 318,
      contract_scans: 74,
      alerts_sent: 56,
      plan: 'pro',
      quota: { api_calls: 1000, scans: 'unlimited' },
    }
  }

  if (endpointId === 'vaults') {
    return {
      vaults: VAULT_CATALOG.map(vaultToApiPayload),
      total_tvl: VAULT_CATALOG.reduce((sum, vault) => sum + vault.tvl, 0),
      count: VAULT_CATALOG.length,
    }
  }

  if (endpointId === 'contract-scan') {
    const address = String(body?.address ?? '0x0')
    const chain = String(body?.chain ?? 'ethereum') as 'ethereum' | 'base' | 'arbitrum' | 'polygon' | 'solana'
    const result = scanContract(address, chain)
    return {
      address: result.address,
      chain: result.chain,
      audit_score: result.auditScore,
      risk_grade: result.riskGrade,
      compiler: result.compiler,
      contract_name: result.contractName,
      is_verified: result.isVerified,
      proxy_detected: result.proxyDetected,
      vulnerabilities: result.vulnerabilities,
      scanned_at: result.scannedAt,
    }
  }

  if (endpointId === 'batch-scan') {
    const addresses = Array.isArray(body?.addresses)
      ? body.addresses.map((item) => String(item))
      : [String(body?.address ?? '0x0')]
    const summary = batchScanWallets({
      addresses,
      chain: (body?.chain as 'ethereum' | 'base' | 'arbitrum' | 'polygon' | 'solana') ?? 'ethereum',
      mode: (body?.mode as 'conservative' | 'balanced' | 'aggressive') ?? 'balanced',
    })
    return {
      count: summary.count,
      average_risk: summary.averageRisk,
      results: summary.results.map((item) => ({
        address: item.address,
        chain: item.chain,
        risk_score: item.riskScore,
        health_score: item.healthScore,
        portfolio_value: item.portfolioValue,
        active_positions: item.activePositions,
        wallet_age_days: item.walletAge,
      })),
    }
  }

  if (endpointId === 'sanctions') {
    return screenAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266')
  }

  if (endpointId === 'trace') {
    const address = String(body?.address ?? '0xabc')
    const depthValue = Number(body?.depth ?? 2)
    const graph = traceAddress(address, Number.isFinite(depthValue) ? depthValue : 2)
    return {
      root: graph.root,
      depth: graph.depth,
      exposure: graph.exposure,
      exposure_path: shortestExposurePath(graph).map((node) => node.address),
      exposure_usd: exposureUsd(graph),
      trace_usd: traceUsd(graph),
      exposure_share: exposureShare(graph),
      max_edge_usd: maxEdge(graph).amountUsd,
      max_edge_share: maxEdge(graph).share,
      max_edge_from: maxEdge(graph).from,
      max_edge_to: maxEdge(graph).to,
      terminal_usd: terminalEdge(graph).amountUsd,
      terminal_share: terminalEdge(graph).share,
      terminal_from: terminalEdge(graph).from,
      terminal_to: terminalEdge(graph).to,
      nodes: graph.nodes.map((node) => ({
        address: node.address,
        hop: node.hop,
        kind: node.kind,
        label: node.label,
        sanctions_status: node.sanctionsStatus,
      })),
      edges: graph.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        amount_usd: edge.amountUsd,
        asset: edge.asset,
      })),
    }
  }

  if (endpointId === 'trace-compare') {
    const depthValue = Number(body?.depth ?? 2)
    const depth = Number.isFinite(depthValue) ? depthValue : 2
    const left = traceAddress(String(body?.left ?? '0xabc'), depth)
    const right = traceAddress(String(body?.right ?? '0xdef'), depth)
    const comparison = compareTraces(left, right)
    const toApi = (graph: ReturnType<typeof traceAddress>) => ({
      root: graph.root,
      depth: graph.depth,
      exposure: graph.exposure,
      exposure_path: shortestExposurePath(graph).map((node) => node.address),
      exposure_usd: exposureUsd(graph),
      trace_usd: traceUsd(graph),
      exposure_share: exposureShare(graph),
      max_edge_usd: maxEdge(graph).amountUsd,
      max_edge_share: maxEdge(graph).share,
      max_edge_from: maxEdge(graph).from,
      max_edge_to: maxEdge(graph).to,
      terminal_usd: terminalEdge(graph).amountUsd,
      terminal_share: terminalEdge(graph).share,
      terminal_from: terminalEdge(graph).from,
      terminal_to: terminalEdge(graph).to,
      nodes: graph.nodes.map((node) => ({
        address: node.address,
        hop: node.hop,
        kind: node.kind,
        label: node.label,
        sanctions_status: node.sanctionsStatus,
      })),
      edges: graph.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        amount_usd: edge.amountUsd,
        asset: edge.asset,
      })),
    })
    return {
      shared: comparison.shared.map((node) => node.address),
      only_left: comparison.onlyLeft,
      only_right: comparison.onlyRight,
      left: toApi(left),
      right: toApi(right),
    }
  }

  if (endpointId === 'alerts') {
    return {
      alerts: [
        { id: '1', severity: 'watch', chain: 'base', message: 'Slippage exceeded 2.5% on swap route' },
        { id: '2', severity: 'critical', chain: 'ethereum', message: 'Contract admin role transferred' },
        { id: '3', severity: 'healthy', chain: 'arbitrum', message: 'Gas window efficient for batch' },
      ],
    }
  }

  const address = String(body?.address ?? '0x0')
  const chain = String(body?.chain ?? 'base')
  const mode = String(body?.mode ?? 'balanced')
  const seed = hashText(`${address}-${chain}-${mode}`)
  const modeDelta = mode === 'conservative' ? -7 : mode === 'aggressive' ? 9 : 0
  const baseRisk = chain === 'ethereum' ? 34 : chain === 'base' ? 24 : 29
  const riskScore = clamp(baseRisk + modeDelta + (seed % 43) - 13, 12, 94)

  return {
    address,
    chain,
    mode,
    risk_score: riskScore,
    health_score: clamp(105 - riskScore + (seed % 9) - 4, 8, 99),
    portfolio_value: 18000 + (seed % 420000),
    active_positions: 5 + (seed % 18),
    wallet_age_days: 80 + (seed % 1320),
  }
}

export function ApiPlayground() {
  const { increment } = useUsageCounters()
  const [selectedId, setSelectedId] = useState('scan')
  const [bodyText, setBodyText] = useState(
    JSON.stringify(API_ENDPOINTS[0].defaultBody, null, 2),
  )
  const [responseText, setResponseText] = useState('')
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState<number | null>(null)

  const endpoint = useMemo(
    () => API_ENDPOINTS.find((item) => item.id === selectedId) ?? API_ENDPOINTS[0],
    [selectedId],
  )

  const selectEndpoint = (id: string) => {
    const next = API_ENDPOINTS.find((item) => item.id === id)
    if (!next) return
    setSelectedId(id)
    setBodyText(next.defaultBody ? JSON.stringify(next.defaultBody, null, 2) : '')
    setResponseText('')
    setStatus(null)
  }

  const execute = async () => {
    setLoading(true)
    const start = performance.now()

    try {
      let parsedBody: Record<string, unknown> | null = null
      if (endpoint.defaultBody !== null || bodyText.trim()) {
        parsedBody = bodyText.trim() ? (JSON.parse(bodyText) as Record<string, unknown>) : null
      }

      await new Promise((resolve) => setTimeout(resolve, 400 + Math.random() * 300))

      const data = mockResponse(endpoint.id, parsedBody)
      const elapsed = Math.round(performance.now() - start)

      setResponseText(JSON.stringify({ ...data, _meta: { latency_ms: elapsed, mock: true } }, null, 2))
      setStatus(200)
      increment('apiCalls')
      if (endpoint.id === 'scan') increment('scans')
      if (endpoint.id === 'contract-scan') increment('contractScans')
      toast.success(`${endpoint.method} ${endpoint.path} — 200 OK`)
    } catch {
      setStatus(400)
      setResponseText(JSON.stringify({ error: 'Invalid JSON body' }, null, 2))
      toast.error('Invalid JSON body')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="page api-page">
      <section className="panel">
        <SectionTitle icon={Terminal} eyebrow="Console" title="Interactive API playground" />
        <p className="api-intro">
          Mock responses for <code>/v1/scan</code>, <code>/v1/trace</code>, <code>/v1/vaults</code>, <code>/v1/usage</code>, and <code>/v1/scan/contract</code>.
          Connect to the FastAPI backend at <code>http://localhost:8000</code> in production.
        </p>
      </section>

      <section className="api-console">
        <aside className="panel endpoint-sidebar">
          {API_ENDPOINTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={clsx('endpoint-button', { active: item.id === selectedId })}
              onClick={() => selectEndpoint(item.id)}
            >
              <span className="method">{item.method}</span>
              <span>{item.path}</span>
              <small>{item.description}</small>
            </button>
          ))}
        </aside>

        <div className="api-editor panel">
          <div className="api-editor-header">
            <strong>
              {endpoint.method} {endpoint.path}
            </strong>
            <button type="button" className="primary-button" onClick={execute} disabled={loading}>
              <Play size={16} aria-hidden="true" />
              {loading ? 'Sending...' : 'Send request'}
            </button>
          </div>

          {endpoint.defaultBody !== null || selectedId === 'scan' || selectedId === 'contract-scan' ? (
            <label className="api-body-label">
              <span>Request body (JSON)</span>
              <textarea
                value={bodyText}
                onChange={(event) => setBodyText(event.target.value)}
                rows={10}
                spellCheck="false"
              />
            </label>
          ) : (
            <p className="api-no-body">No request body required.</p>
          )}

          <div className="api-response">
            <div className="api-response-header">
              <span>Response</span>
              {status ? <span className={clsx('status-code', status === 200 ? 'ok' : 'err')}>{status}</span> : null}
            </div>
            <pre>{responseText || 'Click "Send request" to see the mock response.'}</pre>
          </div>
        </div>
      </section>
    </div>
  )
}