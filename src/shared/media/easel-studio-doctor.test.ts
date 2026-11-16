import { expect, it } from 'vitest'
import {
  easelStudioDoctorReadSchema,
  easelStudioDoctorResultSchema,
  studioDoctorStatus
} from './easel-studio-doctor'
import { easelContentReadSchema } from './easel-content-requests'

it('uses the public read contract and rejects duplicate systems or injected host authority', () => {
  expect(
    easelContentReadSchema.safeParse({ operation: 'environment.doctor', systems: ['codex'] })
      .success
  ).toBe(true)
  for (const request of [
    { operation: 'environment.doctor', systems: ['codex', 'codex'] },
    { operation: 'environment.doctor', hookListener: true },
    { operation: 'environment.doctor', media: { operation: 'environment.check', capabilities: [] } }
  ]) {
    expect(easelStudioDoctorReadSchema.safeParse(request).success).toBe(false)
  }
})

it('retains failure and uncertainty while allowing unused or idle dependencies', () => {
  const idle = [
    { id: 'queue', status: 'on_demand' as const, detail: 'Idle' },
    { id: 'unused', status: 'skipped' as const, detail: 'Unused' }
  ]
  expect(studioDoctorStatus(idle)).toBe('passed')
  const unknown = [
    ...idle,
    { id: 'engine', status: 'unverifiable' as const, detail: 'Disconnected' }
  ]
  expect(studioDoctorStatus(unknown)).toBe('unverifiable')
  expect(
    studioDoctorStatus([...unknown, { id: 'hook', status: 'failed', detail: 'Unavailable' }])
  ).toBe('failed')
  const value = {
    kind: 'environment_doctor',
    scope: 'selected_studio_dependencies',
    status: 'passed',
    checks: unknown,
    agentStates: [],
    taskExecutionVerified: false
  }
  expect(easelStudioDoctorResultSchema.safeParse(value).success).toBe(false)
  expect(
    easelStudioDoctorResultSchema.safeParse({ ...value, status: 'unverifiable' }).success
  ).toBe(true)
  expect(
    easelStudioDoctorResultSchema.safeParse({
      ...value,
      status: 'unverifiable',
      taskExecutionVerified: true
    }).success
  ).toBe(false)
})
