import { describe, expect, it, vi } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { N8nWorkflowDetailSchema } from '../../shared/workflow-n8n-engine-types'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'
import { N8nExecutionSnapshotSchema } from './n8n-execution-snapshot'
import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nNativeHost } from './n8n-native-host'

function fixture() {
  const flow = buildN8nNativeAgentWorkflow({
    url: 'http://127.0.0.1:1234',
    auth: { kind: 'credential', id: 'original', name: 'Original bridge' },
    managedAgentId: 'original-agent',
    workflowId: 'original-flow',
    title: 'Original flow',
    sourceNodeId: 'scaffold',
    prompt: 'Original task'
  })
  const failure = flow.nodes.find((node) => node.name === 'Native failure')
  if (!failure) {
    throw new Error('fixture_failure_missing')
  }
  Object.assign(failure, {
    type: 'n8n-nodes-base.stopAndError',
    typeVersion: 1,
    parameters: {
      errorType: 'errorMessage',
      errorMessage: '={{ "native_task_" + $json.item.status }}'
    }
  })
  delete failure.credentials
  delete flow.connections['Native failure']
  const identity = {
    executionId: '37',
    nodeId: 'scaffold',
    requestId: 'first',
    managedAgentId: 'original-agent'
  }
  const execution = N8nExecutionSnapshotSchema.parse({
    id: '39',
    retryOf: '38',
    workflowId: flow.id,
    status: 'error',
    mode: 'retry',
    startedAt: null,
    workflowData: flow,
    data: {
      resultData: {
        lastNodeExecuted: 'Native failure',
        runData: { 'Native task identity': [{ data: { main: [[{ json: identity }]] } }] }
      }
    }
  })
  const item: NativeChatQueueItem = {
    id: 'original-item',
    hostKey: 'local',
    binding: {
      agent: 'codex',
      sessionId: 'original-session',
      managedAgentId: 'original-agent',
      cwd: '/workspace'
    },
    idempotencyKey: 'original',
    text: 'Original task',
    status: 'failed',
    failureKind: 'not_sent',
    createdAt: '',
    updatedAt: ''
  }
  let workflow = N8nWorkflowDetailSchema.parse({ ...flow, versionId: 'old-version' })
  const events: string[] = []
  const client = {
    getWorkflow: vi.fn<N8nEngineClient['getWorkflow']>().mockImplementation(async () => {
      events.push('read-workflow')
      return structuredClone(workflow)
    }),
    saveWorkflowDraft: vi
      .fn<N8nEngineClient['saveWorkflowDraft']>()
      .mockImplementation(async (_id, draft) => {
        events.push('save-workflow')
        workflow = { ...workflow, ...draft, versionId: 'new-version' }
        return workflow
      }),
    getExecutionSnapshot: vi
      .fn<N8nEngineClient['getExecutionSnapshot']>()
      .mockResolvedValue(execution),
    getExecution: vi.fn<N8nEngineClient['getExecution']>().mockImplementation(async (id) => ({
      ...execution,
      id,
      retryOf: id === '38' ? '37' : null
    })),
    stopExecution: vi.fn<N8nEngineClient['stopExecution']>(),
    resumeBusinessApproval: vi.fn<N8nEngineClient['resumeBusinessApproval']>(),
    retryExecution: vi.fn<N8nEngineClient['retryExecution']>().mockImplementation(async () => {
      events.push('retry-engine')
      return { ...execution, id: '40', retryOf: '39', status: 'waiting' }
    })
  }
  const host = {
    readTask: vi.fn<N8nNativeHost['readTask']>().mockResolvedValue(item),
    cancelTask: vi.fn<N8nNativeHost['cancelTask']>(),
    retryTask: vi.fn<N8nNativeHost['retryTask']>().mockImplementation(async () => {
      events.push('retry-native')
      item.status = 'queued'
      return item
    })
  }
  return {
    item,
    identity,
    execution,
    workflow,
    client,
    host,
    events,
    owner: new N8nExecutionControlOwner(client, host)
  }
}

describe('checked cached-node retry ordering', () => {
  it('verifies the migrated draft before requeuing the same not-sent item and loading it in n8n', async () => {
    const f = fixture()
    await expect(f.owner.retry('39', false)).resolves.toMatchObject({ id: '40', retryOf: '39' })
    expect(f.events).toEqual([
      'read-workflow',
      'save-workflow',
      'read-workflow',
      'retry-native',
      'retry-engine'
    ])
    expect(f.host.retryTask).toHaveBeenCalledExactlyOnceWith({ ...f.identity, itemId: f.item.id })
    expect(f.client.retryExecution).toHaveBeenCalledExactlyOnceWith('39', true)
  })
  it('refuses definition drift before any native or engine retry', async () => {
    const f = fixture()
    f.workflow.nodes[0].parameters.changed = true
    await expect(f.owner.retry('39', false)).rejects.toThrow(
      'n8n_native_task_retry_definition_changed'
    )
    expect(f.client.saveWorkflowDraft).not.toHaveBeenCalled()
    expect(f.host.retryTask).not.toHaveBeenCalled()
    expect(f.client.retryExecution).not.toHaveBeenCalled()
  })
  it.each(['unknown', 'working', 'submitted'] as const)(
    'never migrates or replays a %s task',
    async (status) => {
      const f = fixture()
      f.item.status = status
      await expect(f.owner.retry('39', false)).rejects.toThrow('n8n_native_task_retry_unverifiable')
      expect(f.client.getWorkflow).not.toHaveBeenCalled()
      expect(f.host.retryTask).not.toHaveBeenCalled()
      expect(f.client.retryExecution).not.toHaveBeenCalled()
    }
  )
  it('queries a completed task without replaying its native turn', async () => {
    const f = fixture()
    f.item.status = 'completed'
    delete f.item.failureKind
    await f.owner.retry('39', false)
    expect(f.host.retryTask).not.toHaveBeenCalled()
    expect(f.client.retryExecution).toHaveBeenCalledExactlyOnceWith('39', true)
  })
})
