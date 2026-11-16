import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { describe, expect, it } from 'vitest'
import { approvalPolicyOrganization as organization } from './studio-approval-policy.fixture'
import {
  StudioApprovalKindSchema,
  StudioApprovalPolicySchema
} from '../../shared/studio-approval-policy'
import { resolveApprovalRoute, escalateApprovalRoute } from './studio-approval-policy'

const at = '2026-10-31T10:00:00.000Z'
it.each(['quota_recovery', 'inspection_ticket'] as const)(
  'refuses to turn system setting %s into an Agent approval',
  (kind) => {
    expect(() =>
      resolveApprovalRoute({
        kind,
        requesterId: 'alice',
        at,
        organization: organization(),
        legacy: { mode: 'auto' }
      })
    ).toThrow('runtime_parameters_owner_required')
  }
)

function route(policy: unknown, extra = {}) {
  return resolveApprovalRoute({
    kind: 'organization',
    requesterId: 'alice',
    projectId: 'p1',
    at,
    organization: organization(),
    policy: policy === undefined ? undefined : StudioApprovalPolicySchema.parse(policy),
    legacy: { mode: 'operator' },
    ...extra
  })
}

describe('original approval route policy', () => {
  it('routes a superior rule to the manager, or to the 总管 when the rule names it', () => {
    expect(
      route({ schemaVersion: 1, global: { organization: { mode: 'superior' } } })
    ).toMatchObject({
      mode: 'superior',
      approverId: 'bob'
    })
    expect(
      route({ schemaVersion: 1, global: { organization: { mode: 'superior', approver: 'chief' } } })
    ).toMatchObject({ mode: 'superior', approverId: 'ceo' })
    // The 总管's own request has nobody above it, so it reaches the operator.
    expect(
      route(
        { schemaVersion: 1, global: { organization: { mode: 'superior', approver: 'chief' } } },
        { requesterId: 'ceo', projectId: null }
      )
    ).toMatchObject({ mode: 'operator', approverId: null })
  })
  it('keeps a forbidden rule when the source also requires an operator decision', () => {
    expect(
      route(
        { schemaVersion: 1, global: { organization: { mode: 'forbidden' } }, byRole: {} },
        { operatorOnly: true }
      )
    ).toMatchObject({ mode: 'forbidden' })
  })
  it('keeps the original per-entry route when no rule is configured', () => {
    expect(route(undefined)).toMatchObject({
      mode: 'operator',
      policyRevision: 12,
      source: 'legacy'
    })
    expect(route({ schemaVersion: 1, global: {} })).toMatchObject({
      mode: 'operator',
      source: 'legacy'
    })
    expect(route(undefined, { legacy: { mode: 'superior', approverId: 'bob' } })).toMatchObject({
      mode: 'superior',
      approverId: 'bob'
    })
  })

  it.each(['auto', 'superior', 'operator', 'forbidden'] as const)(
    'resolves explicit %s without changing the original owner',
    (mode) => {
      expect(route({ schemaVersion: 1, global: { organization: { mode } } })).toMatchObject({
        mode,
        source: 'global',
        approverId: mode === 'superior' ? 'bob' : null
      })
    }
  )

  it('keeps a forbidden rule forbidden even within an automatic amount tier', () => {
    expect(
      route(
        {
          schemaVersion: 1,
          global: {
            organization: {
              mode: 'forbidden',
              amountTiers: [{ currency: 'CNY', maxMinor: 100, mode: 'auto' }]
            }
          }
        },
        { amount: { currency: 'CNY', minor: 50 } }
      )
    ).toMatchObject({ mode: 'forbidden' })
  })

  it('holds amounts above all configured ceilings even when the base mode is auto', () => {
    expect(
      route(
        {
          schemaVersion: 1,
          global: {
            organization: {
              mode: 'auto',
              amountTiers: [{ currency: 'CNY', maxMinor: 10000, mode: 'superior' }]
            }
          }
        },
        { amount: { currency: 'CNY', minor: 20000 } }
      )
    ).toMatchObject({ mode: 'operator' })
  })

  it('requires trusted amount and matching currency before applying an inclusive tier', () => {
    const policy = {
      schemaVersion: 1,
      global: {
        organization: {
          mode: 'operator',
          amountTiers: [{ currency: 'CNY', maxMinor: 10000, mode: 'superior' }]
        }
      }
    }
    expect(route(policy, { amount: { currency: 'CNY', minor: 10000 } })).toMatchObject({
      mode: 'superior',
      conditionsHit: ['amount:CNY:10000']
    })
    expect(route(policy, { amount: { currency: 'CNY', minor: 10001 } })).toMatchObject({
      mode: 'operator'
    })
    expect(route(policy, { amount: { currency: 'USD', minor: 0 } })).toMatchObject({
      mode: 'operator'
    })
    expect(route(policy)).toMatchObject({ mode: 'operator' })
    expect(() => route(policy, { amount: { currency: 'CNY', minor: -1 } })).toThrow()
  })

  it('does not merge a different project post into the active scope', () => {
    const org = organization()
    org.agents[0]?.assignments.push({ projectId: 'p2', roleIds: ['manager'] })
    const policy = {
      schemaVersion: 1,
      global: { organization: { mode: 'operator' } },
      byRole: {
        worker: { organization: { mode: 'superior' } },
        manager: { organization: { mode: 'forbidden' } }
      }
    }
    expect(route(policy, { organization: org })).toMatchObject({ mode: 'superior', source: 'role' })
    org.agents[0]?.assignments.push({ projectId: 'p1', roleIds: ['manager'] })
    expect(route(policy, { organization: org })).toMatchObject({ mode: 'forbidden' })
  })

  it('skips vacant and self-held superior posts and never grants self-approval', () => {
    const org = organization()
    org.agents = org.agents.filter((agent) => agent.agentId !== 'bob')
    const policy = { schemaVersion: 1, global: { organization: { mode: 'superior' } } }
    expect(route(policy, { organization: org })).toMatchObject({
      mode: 'superior',
      approverId: 'ceo'
    })
    org.agents[0]?.assignments.push({ projectId: 'p1', roleIds: ['manager'] })
    expect(route(policy, { organization: org })).toMatchObject({
      mode: 'superior',
      approverId: 'ceo'
    })
    expect(route(policy, { requesterId: 'ceo', organization: org })).toMatchObject({
      mode: 'operator',
      approverId: null
    })
  })

  it('falls back to the operator on ambiguous superiors or a reporting cycle', () => {
    const org = organization()
    const existingManager = org.agents.find((agent) => agent.agentId === 'bob')
    if (!existingManager) {
      throw new Error('fixture manager missing')
    }
    org.agents.push({ ...existingManager, agentId: 'other-manager' })
    const policy = { schemaVersion: 1, global: { organization: { mode: 'superior' } } }
    expect(route(policy, { organization: org })).toMatchObject({ mode: 'operator' })
    org.agents = org.agents.filter(
      (agent) => agent.agentId !== 'bob' && agent.agentId !== 'other-manager'
    )
    const manager = org.roles.find((role) => role.id === 'manager')
    if (manager) {
      manager.managerRoleId = 'worker'
    }
    expect(route(policy, { organization: org })).toMatchObject({ mode: 'operator' })
  })

  it('downgrades automatic decisions at the cap and fails closed without original usage evidence', () => {
    const policy = {
      schemaVersion: 1,
      global: {
        organization: { mode: 'auto', rateLimit: { hour: 2, day: 5, overflow: 'superior' } }
      }
    }
    expect(route(policy, { usage: { hour: 1, day: 4 } })).toMatchObject({ mode: 'auto' })
    expect(route(policy, { usage: { hour: 2, day: 4 } })).toMatchObject({ mode: 'superior' })
    expect(route(policy, { usage: { hour: 1, day: 5 } })).toMatchObject({ mode: 'superior' })
    expect(route(policy)).toMatchObject({ mode: 'operator', conditionsHit: ['usage_unverifiable'] })
  })

  it.each(['operator', 'forbidden', 'wait', 'superior'] as const)(
    'freezes request policy and applies timeout %s through the same route',
    (action) => {
      const policy = {
        schemaVersion: 1,
        global: { organization: { mode: 'superior', timeout: { minutes: 5, action } } }
      }
      const original = route(policy)
      policy.global.organization.timeout.minutes = 60
      expect(
        escalateApprovalRoute(original, {
          at: '2026-10-31T10:04:59.999Z',
          organization: organization(),
          requesterId: 'alice',
          projectId: 'p1'
        })
      ).toEqual(original)
      const escalated = escalateApprovalRoute(original, {
        at: '2026-10-31T10:05:00.000Z',
        organization: organization(),
        requesterId: 'alice',
        projectId: 'p1'
      })
      expect(escalated).toMatchObject({
        mode: action === 'wait' ? 'superior' : action,
        policyRevision: 12
      })
      if (action === 'superior') {
        expect(escalated.approverId).toBe('ceo')
      }
    }
  )

  it('rejects unknown kinds, unknown fields and malformed limit values', () => {
    expect(() =>
      StudioApprovalPolicySchema.parse({ schemaVersion: 1, global: { invented: { mode: 'auto' } } })
    ).toThrow()
    expect(() =>
      StudioApprovalPolicySchema.parse({
        schemaVersion: 1,
        global: { organization: { mode: 'auto', rateLimit: { hour: -1, overflow: 'operator' } } }
      })
    ).toThrow()
    expect(() =>
      StudioApprovalPolicySchema.parse({
        schemaVersion: 1,
        global: { organization: { mode: 'auto', future: true } }
      })
    ).toThrow()
  })

  it('limits superior assignments using original recorded usage and defers unverifiable usage', () => {
    const policy = {
      schemaVersion: 1,
      superiorHourlyLimit: 2,
      global: { organization: { mode: 'superior' } }
    }
    expect(
      route(policy, { superiorUsage: (id: string) => (id === 'bob' ? 1 : Number.NaN) })
    ).toMatchObject({ mode: 'superior', approverId: 'bob' })
    expect(route(policy, { superiorUsage: () => 2 })).toMatchObject({
      mode: 'operator',
      conditionsHit: ['superior_rate_limit']
    })
    expect(route(policy)).toMatchObject({
      mode: 'operator',
      conditionsHit: ['superior_usage_unverifiable']
    })
  })

  it('requires recovery evidence before automatic resolution and keeps the native proxy disabled', () => {
    expect(
      route(
        { schemaVersion: 1, global: { unknown_result: { mode: 'auto' } } },
        { kind: 'unknown_result' }
      )
    ).toMatchObject({ mode: 'superior', approverId: 'bob' })
    expect(
      route(
        { schemaVersion: 1, global: { native_tool: { mode: 'superior' } } },
        { kind: 'native_tool' }
      )
    ).toMatchObject({ mode: 'operator' })
  })
})

it('hands a superior route with no reachable superior to the fallback approver', () => {
  const organization: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [],
    roles: [],
    agents: []
  }
  const route = resolveApprovalRoute({
    kind: 'hiring',
    requesterId: 'former-manager',
    projectId: null,
    at: '2026-11-03T12:00:00.000Z',
    organization,
    policy: { schemaVersion: 1, global: { hiring: { mode: 'superior' } } },
    legacy: { mode: 'operator' },
    fallbackApproverId: 'chief'
  })
  expect(route).toMatchObject({ mode: 'superior', approverId: 'chief' })
  expect(route.conditionsHit).toContain('superior_fallback')
})

describe('R16 sensitive actions always remain with the operator', () => {
  it.each(['spend', 'publish', 'irreversible', 'privacy'])(
    '%s cannot be automatically approved or delegated by a policy rule',
    (value) => {
      const kind = StudioApprovalKindSchema.parse(value)
      for (const mode of ['auto', 'superior'] as const) {
        const resolved = resolveApprovalRoute({
          kind,
          requesterId: 'alice',
          projectId: 'p1',
          at,
          organization: organization(),
          legacy: { mode },
          policy: StudioApprovalPolicySchema.parse({
            schemaVersion: 1,
            global: { [kind]: { mode } }
          })
        })
        expect(resolved).toMatchObject({ mode: 'operator', approverId: null })
      }
    }
  )
})
