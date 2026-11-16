import { expect, it } from 'vitest'
import {
  resolveStudioRuntimeParameters,
  StudioRuntimeParametersSchema
} from './studio-runtime-parameters'

it('bounds callback cold recovery through the original runtime parameters', () => {
  expect(resolveStudioRuntimeParameters().n8nCallbackRecoveryLimit).toBe(10)
  expect(
    resolveStudioRuntimeParameters({ n8nCallbackRecoveryLimit: 25 }).n8nCallbackRecoveryLimit
  ).toBe(25)
  for (const n8nCallbackRecoveryLimit of [0, 251, 1.5]) {
    expect(StudioRuntimeParametersSchema.safeParse({ n8nCallbackRecoveryLimit }).success).toBe(
      false
    )
  }
})

it('uses WP19 defaults and validates persisted subscription thresholds through the original settings schema', () => {
  expect(resolveStudioRuntimeParameters().subscriptionRotation).toEqual({
    rotationUsedPercent: 90,
    quotaSnapshotMaxAgeSeconds: 300,
    rotationMode: 'automatic',
    returnUsedPercent: 0
  })
  expect(
    resolveStudioRuntimeParameters({ subscriptionRotation: { rotationUsedPercent: 75 } })
      .subscriptionRotation
  ).toEqual({
    rotationUsedPercent: 75,
    quotaSnapshotMaxAgeSeconds: 300,
    rotationMode: 'automatic',
    returnUsedPercent: 0
  })
  for (const subscriptionRotation of [
    { rotationUsedPercent: 0 },
    { rotationUsedPercent: 101 },
    { quotaSnapshotMaxAgeSeconds: 0 },
    { quotaSnapshotMaxAgeSeconds: 3601 },
    { quotaSnapshotMaxAgeSeconds: 1.5 },
    { enabled: true }
  ]) {
    expect(StudioRuntimeParametersSchema.safeParse({ subscriptionRotation }).success).toBe(false)
  }
})

it.each([
  'easelUpstreamCheckHours',
  'discussionExtensionMaxRounds',
  'discussionApprovalHours',
  'notificationDedupMinutes',
  'ticketStaleHours',
  'notificationBatchSeconds',
  'pendingOverdueMinutes',
  'pendingToastSeconds'
])('rejects invalid %s values', (key) => {
  for (const value of [0, -1, 100_000, 1.5, Number.NaN]) {
    expect(StudioRuntimeParametersSchema.safeParse({ [key]: value }).success).toBe(false)
  }
})

it('defaults to 30 minutes and accepts an explicit next-evaluation threshold', () => {
  expect(resolveStudioRuntimeParameters().unknownMinutes).toBe(30)
  expect(resolveStudioRuntimeParameters({ unknownMinutes: 5 }).unknownMinutes).toBe(5)
})

it.each([0, -1, 10_081, 1.5, Number.NaN])('rejects invalid runtime thresholds: %s', (value) => {
  expect(StudioRuntimeParametersSchema.safeParse({ unknownMinutes: value }).success).toBe(false)
})

it('defaults to one approved extension round and a 24-hour approval timeout', () => {
  expect(resolveStudioRuntimeParameters()).toMatchObject({
    discussionExtensionMaxRounds: 1,
    discussionApprovalHours: 24
  })
})

it('ignores retired recovery switches across all native systems without discarding other parameters', () => {
  for (const provider of ['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode']) {
    const parsed = StudioRuntimeParametersSchema.parse({
      quotaRecoveryMode: 'manual',
      quotaRecoveryOverrides: { [provider]: 'manual' },
      quotaProbeSeconds: 45
    })
    expect(parsed).toEqual({ quotaProbeSeconds: 45 })
  }
  expect(StudioRuntimeParametersSchema.safeParse({ unrelatedTypo: true }).success).toBe(false)
})
