import { expect, it, vi } from 'vitest'
import type { N8nEngineApi } from '../../../../shared/workflow-n8n-engine-types'
import { openScopedN8nExecution, scopedN8nControlApi } from './n8n-scoped-control-api'

const run = {
  id: 'retry/4',
  workflowId: 'workflow/1',
  status: 'error',
  mode: 'manual',
  startedAt: null,
  stoppedAt: null
}
const selection = { connectionId: 'original-engine', baseUrl: 'https://engine.example/base', run }
function fixture() {
  const getStatus = vi.fn<N8nEngineApi['getStatus']>().mockResolvedValue({
    settings: { connectionId: 'original-engine', baseUrl: selection.baseUrl },
    hasCredential: true,
    protectionGap: null
  })
  return { api: { getStatus }, openEditor: vi.fn(async () => true) }
}
it('keeps every control, including a new retry execution, addressed to the captured engine', async () => {
  const execution = { ...run, id: 'retry-next' }
  const controls = {
    execution: run,
    nativeTask: { state: 'none' as const },
    businessApproval: false,
    cancellationPending: false
  }
  const scoped = {
    getControls: vi.fn().mockResolvedValue(controls),
    getOutputs: vi.fn(),
    decide: vi.fn().mockResolvedValue(controls),
    cancel: vi.fn().mockResolvedValue(controls),
    retry: vi.fn().mockResolvedValue(execution)
  }
  const api = scopedN8nControlApi(scoped, 'original-engine')
  const next = await api.retryExecution(run.id)
  await api.getExecutionControls(next.id)
  const approvalRef = `sha256:${'a'.repeat(64)}`
  const notes = 'Preserve this original review note.\n{{ literal }}'
  await api.decideExecution(next.id, 'approved', approvalRef, notes)
  await api.cancelExecution(next.id)
  expect(scoped.retry).toHaveBeenCalledExactlyOnceWith({
    connectionId: 'original-engine',
    executionId: run.id
  })
  expect(scoped.getControls).toHaveBeenCalledExactlyOnceWith({
    connectionId: 'original-engine',
    executionId: 'retry-next'
  })
  expect(scoped.decide).toHaveBeenCalledExactlyOnceWith({
    connectionId: 'original-engine',
    executionId: 'retry-next',
    decision: 'approved',
    approvalRef,
    notes
  })
  expect(scoped.cancel).toHaveBeenCalledExactlyOnceWith({
    connectionId: 'original-engine',
    executionId: 'retry-next'
  })
})
it('reviews the new execution through the captured original base path with encoded IDs', async () => {
  const f = fixture()
  expect(await openScopedN8nExecution(f.api, selection, run, f.openEditor)).toBe(true)
  expect(f.openEditor).toHaveBeenCalledExactlyOnceWith(
    'https://engine.example/base/workflow/workflow%2F1/executions/retry%2F4'
  )
})
it('does not navigate when the service was replaced despite a reused execution ID', async () => {
  const f = fixture()
  f.api.getStatus.mockResolvedValue({
    settings: { connectionId: 'new-engine', baseUrl: 'https://another.example' },
    hasCredential: true,
    protectionGap: null
  })
  expect(await openScopedN8nExecution(f.api, selection, run, f.openEditor)).toBe(false)
  expect(f.openEditor).not.toHaveBeenCalled()
})
it('does not navigate after an unverifiable status read or pretend a failed guest opened', async () => {
  const f = fixture()
  f.api.getStatus.mockRejectedValueOnce(new Error('private connection detail'))
  expect(await openScopedN8nExecution(f.api, selection, run, f.openEditor)).toBe(false)
  expect(f.openEditor).not.toHaveBeenCalled()
  f.openEditor.mockRejectedValueOnce(new Error('original browser guest unavailable'))
  expect(await openScopedN8nExecution(f.api, selection, run, f.openEditor)).toBe(false)
})
