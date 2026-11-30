import type { SanctionStatus } from './sanctions'
import type { Exposure } from './trace'
import type { AlertHistoryItem, AlertRule, ChainId } from './types'
import { riskTone } from './utils'

export interface RuleContext {
  address: string
  chain: ChainId
  riskScore: number
  sanctionsStatus: SanctionStatus
  exposure: Exposure
  largestTransferUsd: number
}

function reasonFor(rule: AlertRule, ctx: RuleContext) {
  if (rule.type === 'slippage') {
    if (ctx.riskScore < rule.threshold) return null
    return `risk score ${ctx.riskScore} >= threshold ${rule.threshold}`
  }

  if (rule.type === 'contract') {
    const reasons: string[] = []
    if (ctx.exposure !== 'none') reasons.push(`exposure ${ctx.exposure}`)
    if (ctx.sanctionsStatus === 'hit') reasons.push('sanctions hit')
    if (reasons.length === 0) return null
    return reasons.join(', ')
  }

  if (rule.type === 'whale') {
    const minimum = rule.threshold * 100
    if (ctx.largestTransferUsd < minimum) return null
    return `largest transfer ${ctx.largestTransferUsd} >= ${minimum}`
  }

  return null
}

export function evaluateRules(rules: AlertRule[], ctx: RuleContext): AlertHistoryItem[] {
  return rules.flatMap((rule) => {
    if (!rule.enabled || rule.chain !== ctx.chain) return []
    const reason = reasonFor(rule, ctx)
    if (!reason) return []
    return [
      {
        id: `${rule.id}-${ctx.address}`,
        ruleName: rule.name,
        message: `${ctx.address} triggered ${rule.name}: ${reason}`,
        severity: riskTone(ctx.riskScore),
        chain: ctx.chain,
        timestamp: Date.now(),
      },
    ]
  })
}
