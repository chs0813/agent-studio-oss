import { expect, it } from 'vitest'
import {
  StudioApprovalPolicySchema,
  StudioApprovalPolicyWriteSchema
} from './studio-approval-policy'
import { resolveStudioRuntimeApproval } from './studio-runtime-approval'

it('references only the original system inspection setting', () => {
  expect(resolveStudioRuntimeApproval({ kind: 'inspection_ticket' })).toMatchObject({
    mode: 'operator',
    setting: 'operations.autoRepairTicket',
    scope: 'system'
  })
  expect(
    resolveStudioRuntimeApproval({
      kind: 'inspection_ticket',
      settings: { autoRepairTicket: true }
    }).mode
  ).toBe('auto')
})

it.each(['quota_recovery', 'inspection_ticket'] as const)(
  'keeps %s historical policy readable but prevents ineffective duplicate writes',
  (kind) => {
    const global = { schemaVersion: 1, global: { [kind]: { mode: 'auto' } } }
    const role = { schemaVersion: 1, global: {}, byRole: { worker: { [kind]: { mode: 'auto' } } } }
    for (const policy of [global, role]) {
      expect(StudioApprovalPolicySchema.safeParse(policy).success).toBe(true)
      expect(
        StudioApprovalPolicyWriteSchema.safeParse({ expectedRevision: 0, policy }).success
      ).toBe(false)
    }
  }
)
