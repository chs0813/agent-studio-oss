import { describe, expect, it } from 'vitest'
import { applyStudioApprovalPreset } from './studio-approval-presets'

describe('Studio approval presets', () => {
  it('keeps role overrides and conditions while leaving runtime actions with their original owner', () => {
    const policy = applyStudioApprovalPreset(
      {
        schemaVersion: 1,
        global: {
          spend: {
            mode: 'superior',
            amountTiers: [{ currency: 'USD', maxMinor: 500, mode: 'operator' }]
          }
        },
        byRole: { manager: { discussion: { mode: 'forbidden' } } }
      },
      'balanced'
    )
    expect(policy.global.spend).toEqual({
      mode: 'operator',
      amountTiers: [{ currency: 'USD', maxMinor: 500, mode: 'operator' }]
    })
    expect(policy.global.discussion?.mode).toBe('auto')
    expect(policy.global.external_agent?.mode).toBe('operator')
    expect(policy.global.quota_recovery).toBeUndefined()
    expect(policy.global.inspection_ticket).toBeUndefined()
    expect(policy.byRole?.manager.discussion?.mode).toBe('forbidden')
  })

  it('makes the conservative preset operator approved without mutating its input', () => {
    const source = { schemaVersion: 1 as const, global: {} }
    const policy = applyStudioApprovalPreset(source, 'conservative')
    expect(policy.global.discussion?.mode).toBe('auto')
    expect(
      Object.entries(policy.global)
        .filter(([kind]) => kind !== 'discussion')
        .every(([, rule]) => rule.mode === 'operator')
    ).toBe(true)
    expect(source.global).toEqual({})
  })
})

describe('delegated preset', () => {
  it('keeps sensitive actions with the operator and routes recovery to the reporting line', () => {
    const policy = applyStudioApprovalPreset({ schemaVersion: 1, global: {} }, 'delegated')
    for (const kind of ['spend', 'publish', 'irreversible', 'privacy'] as const) {
      expect(policy.global[kind]).toEqual({ mode: 'operator' })
    }
    expect(policy.global.human_required).toEqual({ mode: 'auto' })
    expect(policy.global.unknown_result).toEqual({ mode: 'auto' })
    expect(policy.global.hiring).toEqual({ mode: 'superior' })
    expect(policy.global.mention_grant).toEqual({ mode: 'auto' })
    expect(policy.global.permission).toEqual({ mode: 'superior', approver: 'chief' })
    expect(policy.global.external_agent).toEqual({ mode: 'superior', approver: 'chief' })
    expect(policy.global.quota_recovery).toBeUndefined()
  })
})

it('makes recoverable work and bounded conversations automatic in the balanced preset', () => {
  const policy = applyStudioApprovalPreset({ schemaVersion: 1, global: {} }, 'balanced')
  for (const kind of [
    'human_required',
    'unknown_result',
    'mention_grant',
    'conversation',
    'discussion'
  ] as const) {
    expect(policy.global[kind]?.mode).toBe('auto')
  }
  for (const kind of ['spend', 'publish', 'irreversible', 'privacy'] as const) {
    expect(policy.global[kind]?.mode).toBe('operator')
  }
})
