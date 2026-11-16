import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runWith, sourceNode } from '../workflow/workflow-data-plane-test-fixtures'
import { registerTaskBusHandlers } from './task-bus'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) => handlers.set(name, handler)
  }
}))
vi.mock('./browser-renderer-trust', () => ({ requireTrustedBrowserRenderer: vi.fn() }))
vi.mock('./workflow-review', () => ({ registerWorkflowReviewHandlers: vi.fn() }))
vi.mock('./n8n-review-tasks', () => ({ registerN8nReviewTaskHandlers: vi.fn() }))

beforeEach(() => handlers.clear())

describe('original workflow owner IPC', () => {
  function fixture() {
    const run = runWith([sourceNode()])
    const store = {
      getTaskBusRecords: vi.fn(() => []),
      getWorkflowRuns: vi.fn(() => [run]),
      getManagedAgentInstances: vi.fn(() => []),
      getManagedAgentDirectory: vi.fn(),
      saveManagedAgentStructure: vi.fn()
    }
    const close = registerTaskBusHandlers(store, null)
    return { run, store, close }
  }

  it('leaves no legacy dispatch, approval or recovery IPC writer', () => {
    const { close } = fixture()
    for (const channel of [
      'taskBus:dispatch',
      'taskBus:prepare',
      'workflow:start',
      'workflow:approve',
      'workflow:reject',
      'workflow:recover'
    ]) {
      expect(handlers.has(channel), channel).toBe(false)
    }
    expect(handlers.has('taskBus:listSessionArtifacts')).toBe(true)
    close()
  })

  it('reads stored history without constructing an execution owner', async () => {
    const { run, close } = fixture()
    expect(await handlers.get('workflow:list')?.()).toEqual([run])
    expect(await handlers.get('workflow:get')?.({}, run.workflowRunId)).toEqual(run)
    expect(await handlers.get('workflow:get')?.({}, 'missing')).toBeNull()
    expect(await handlers.get('taskBus:list')?.()).toMatchObject({ dispatchEnabled: false })
    close()
  })

  it('keeps cancellation with the original native owner and refuses an unavailable owner', async () => {
    const { close } = fixture()
    await expect(
      handlers.get('workflow:cancel')?.({}, { workflowRunId: 'missing' })
    ).rejects.toThrow('workflow_native_execution_authority_unavailable')
    close()
  })
})
