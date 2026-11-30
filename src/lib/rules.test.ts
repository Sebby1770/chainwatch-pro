import { describe, expect, it } from 'vitest'
import { evaluateRules, type RuleContext } from './rules'
import type { AlertRule } from './types'

function rule(overrides: Partial<AlertRule> = {}): AlertRule {
  return {
    id: 'rule-1',
    name: 'Desk rule',
    chain: 'ethereum',
    type: 'slippage',
    threshold: 50,
    enabled: true,
    ...overrides,
  }
}

function ctx(overrides: Partial<RuleContext> = {}): RuleContext {
  return {
    address: '0xabc',
    chain: 'ethereum',
    riskScore: 10,
    sanctionsStatus: 'clear',
    exposure: 'none',
    largestTransferUsd: 0,
    ...overrides,
  }
}

describe('evaluateRules', () => {
  it('fires slippage rules at the risk threshold and stays silent below it', () => {
    const slippage = rule({ id: 'slip', type: 'slippage', threshold: 70, name: 'Slippage guard' })
    const fired = evaluateRules([slippage], ctx({ riskScore: 70 }))
    expect(fired).toHaveLength(1)
    expect(fired[0].id).toBe('slip-0xabc')
    expect(fired[0].severity).toBe('critical')
    expect(fired[0].message).toContain('0xabc')
    expect(fired[0].message).toContain('risk score 70 >= threshold 70')
    expect(evaluateRules([slippage], ctx({ riskScore: 69 }))).toEqual([])
  })

  it('fires contract rules on exposure or a sanctions hit and stays silent otherwise', () => {
    const contract = rule({ id: 'contract', type: 'contract', name: 'Contract watcher' })
    const byExposure = evaluateRules([contract], ctx({ exposure: 'indirect', sanctionsStatus: 'clear', riskScore: 20 }))
    expect(byExposure).toHaveLength(1)
    expect(byExposure[0].message).toContain('0xabc')
    expect(byExposure[0].message).toContain('exposure indirect')
    expect(byExposure[0].severity).toBe('healthy')

    const byHit = evaluateRules([contract], ctx({ exposure: 'none', sanctionsStatus: 'hit', riskScore: 90 }))
    expect(byHit).toHaveLength(1)
    expect(byHit[0].id).toBe('contract-0xabc')
    expect(byHit[0].message).toContain('sanctions hit')
    expect(byHit[0].severity).toBe('critical')

    expect(evaluateRules([contract], ctx({ exposure: 'none', sanctionsStatus: 'watch' }))).toEqual([])
  })

  it('fires whale rules at threshold * 100 and stays silent below it', () => {
    const whale = rule({ id: 'whale', type: 'whale', threshold: 10, name: 'Whale watcher' })
    const fired = evaluateRules([whale], ctx({ largestTransferUsd: 1000, riskScore: 50 }))
    expect(fired).toHaveLength(1)
    expect(fired[0].id).toBe('whale-0xabc')
    expect(fired[0].severity).toBe('watch')
    expect(fired[0].message).toContain('0xabc')
    expect(fired[0].message).toContain('largest transfer 1000 >= 1000')
    expect(evaluateRules([whale], ctx({ largestTransferUsd: 999 }))).toEqual([])
  })

  it('ignores disabled rules and rules for a different chain', () => {
    const disabled = rule({ type: 'slippage', threshold: 1, enabled: false })
    expect(evaluateRules([disabled], ctx({ riskScore: 80 }))).toEqual([])
    const otherChain = rule({ id: 'base-slip', type: 'slippage', threshold: 1, chain: 'base' })
    expect(evaluateRules([otherChain], ctx({ chain: 'ethereum', riskScore: 80 }))).toEqual([])
  })
})
