import { expect, it, vi } from 'vitest'
import { recoverN8nCallbackHost } from './n8n-callback-recovery'
import { STUDIO_RUNTIME_PARAMETER_LIMITS } from '../../shared/studio-runtime-parameters'
const N8N_CALLBACK_RECOVERY_VERIFICATION_LIMIT =
  STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.default

const connectionId = 'original-bridge'
type Launch = {
  workflowRunId: string
  connectionId: string
  bridge: { connectionId: string }
  executionId?: string
  terminalExecution?: { id: string; status: string }
}
function fixture(status: 'success' | 'running' | 'unverifiable' = 'success', count = 1) {
  const launches: Launch[] = Array.from({ length: count }, (_, index) => ({
    workflowRunId: `run-${index}`,
    connectionId: 'engine',
    bridge: { connectionId },
    executionId: `execution-${index}`
  }))
  const ensureReady = vi.fn(async () => {})
  const verify = vi.fn(async (launch: Launch) => {
    if (status === 'unverifiable') {
      throw new Error('unreachable')
    }
    if (status === 'success' && launch.executionId) {
      launch.terminalExecution = { id: launch.executionId, status }
    }
  })
  const journal = {
    listForRecovery: vi.fn((limit: number) =>
      launches.filter((launch) => !launch.terminalExecution).slice(0, limit)
    ),
    get: (id: string) => launches.find((launch) => launch.workflowRunId === id) ?? null
  }
  return {
    launches,
    ensureReady,
    verify,
    journal,
    input: {
      connectionId,
      pendingNativeWork: false,
      limit: N8N_CALLBACK_RECOVERY_VERIFICATION_LIMIT,
      ensureReady,
      verify,
      journal
    }
  }
}

it('does not start callbacks for idle configuration or proven terminal history', async () => {
  const empty = fixture('success', 0)
  await recoverN8nCallbackHost(empty.input)
  expect(empty.ensureReady).not.toHaveBeenCalled()
  const f = fixture()
  await recoverN8nCallbackHost(f.input)
  await recoverN8nCallbackHost(f.input)
  expect(f.verify).toHaveBeenCalledTimes(1)
  expect(f.ensureReady).not.toHaveBeenCalled()
})

it.each(['running', 'unverifiable'] as const)(
  'restores the original host for %s execution facts',
  async (status) => {
    const f = fixture(status)
    await recoverN8nCallbackHost(f.input)
    expect(f.ensureReady).toHaveBeenCalledTimes(1)
  }
)

it('restores native work without probing unrelated historical engine executions', async () => {
  const f = fixture()
  await recoverN8nCallbackHost({ ...f.input, pendingNativeWork: true })
  expect(f.ensureReady).toHaveBeenCalledOnce()
  expect(f.verify).not.toHaveBeenCalled()
})

it('bounds legacy verification and keeps overflow unverifiable', async () => {
  const f = fixture('success', N8N_CALLBACK_RECOVERY_VERIFICATION_LIMIT + 2)
  await recoverN8nCallbackHost(f.input)
  expect(f.verify).toHaveBeenCalledTimes(N8N_CALLBACK_RECOVERY_VERIFICATION_LIMIT)
  expect(f.journal.listForRecovery).toHaveBeenCalledWith(
    N8N_CALLBACK_RECOVERY_VERIFICATION_LIMIT + 1
  )
  expect(f.ensureReady).toHaveBeenCalledOnce()
})
