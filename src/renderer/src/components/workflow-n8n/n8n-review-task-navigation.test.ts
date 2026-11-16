import { expect, it, vi } from 'vitest'
import { openN8nReviewTaskExecution } from './n8n-review-task-navigation'

it('opens only the task’s original engine after checking the current connection', async () => {
  const getStatus = vi.fn().mockResolvedValue({
    settings: {
      baseUrl: 'http://localhost:5678',
      engineNamespace: 'original-engine',
      connectionId: 'epoch'
    },
    hasCredential: true
  })
  const open = vi.fn(async () => true)
  const task = {
    workflowId: 'flow/path',
    executionId: 'run 1',
    engineConnectionId: 'original-engine'
  }
  expect(await openN8nReviewTaskExecution({ getStatus }, task, open)).toBe(true)
  expect(open).toHaveBeenCalledWith('http://localhost:5678/workflow/flow%2Fpath/executions/run%201')
  getStatus.mockResolvedValue({
    settings: {
      baseUrl: 'http://localhost:9999',
      engineNamespace: 'other-engine',
      connectionId: 'new-epoch'
    },
    hasCredential: true
  })
  expect(await openN8nReviewTaskExecution({ getStatus }, task, open)).toBe(false)
  expect(open).toHaveBeenCalledTimes(1)
})
