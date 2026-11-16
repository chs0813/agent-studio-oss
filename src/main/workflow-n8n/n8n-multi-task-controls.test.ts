import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nEngineClient } from './n8n-engine-client'
import { N8nExecutionSnapshotSchema } from './n8n-execution-snapshot'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'
import { N8nAgentTaskIdentitySchema } from './n8n-native-agent-task'

function fixture() {
  const identities = ['draft', 'review'].map((nodeId) => ({
    executionId: '1',
    engineConnectionId: 'engine',
    nodeId,
    requestId: 'first',
    managedAgentId: `${nodeId}-agent`
  }))
  const nodes = identities.map((identity) => {
    const node = buildN8nNativeAgentWorkflow({
      url: 'http://127.0.0.1:9401',
      managedAgentId: identity.managedAgentId,
      auth: { kind: 'credential', id: 'protected', name: 'Original bridge' },
      workflowId: 'flow',
      title: 'Review',
      prompt: 'Review draft',
      sourceNodeId: identity.nodeId,
      engineConnectionId: identity.engineConnectionId
    }).nodes.find((entry) => entry.name === 'Native task identity')
    if (!node) {
      throw new Error('Missing original identity node')
    }
    return { ...node, name: `${identity.nodeId} identity` }
  })
  const snapshot = N8nExecutionSnapshotSchema.parse({
    id: '1',
    workflowId: 'flow',
    status: 'error',
    mode: 'manual',
    startedAt: null,
    workflowData: { nodes },
    data: {
      resultData: {
        runData: Object.fromEntries(
          nodes.map((node, index) => [
            node.name,
            [{ data: { main: [[{ json: identities[index] }]] } }]
          ])
        )
      }
    }
  })
  const items: NativeChatQueueItem[] = identities.map((identity) => ({
    id: `${identity.nodeId}-item`,
    hostKey: 'local',
    binding: {
      agent: 'codex',
      sessionId: identity.nodeId,
      managedAgentId: identity.managedAgentId,
      cwd: '/workspace'
    },
    idempotencyKey: identity.nodeId,
    text: 'Task',
    status: 'completed',
    createdAt: '',
    updatedAt: ''
  }))
  const itemFor = (nodeId: string) => {
    const item = items.find((entry) => entry.id === `${nodeId}-item`)
    if (!item) {
      throw new Error('Missing fixture task')
    }
    return item
  }
  const host = {
    readTask: vi
      .fn<N8nNativeHost['readTask']>()
      .mockImplementation(async (identity) =>
        itemFor(N8nAgentTaskIdentitySchema.parse(identity).nodeId)
      ),
    retryTask: vi.fn(async (input: unknown) => {
      const { nodeId } = N8nAgentTaskIdentitySchema.extend({ itemId: z.string() }).parse(input)
      const item = itemFor(nodeId)
      item.status = 'queued'
      return item
    }),
    cancelTask: vi
      .fn<N8nNativeHost['cancelTask']>()
      .mockImplementation(async (identity) =>
        itemFor(N8nAgentTaskIdentitySchema.parse(identity).nodeId)
      )
  }
  const client = {
    getExecutionSnapshot: vi
      .fn<N8nEngineClient['getExecutionSnapshot']>()
      .mockImplementation(async () => snapshot),
    getExecution: vi.fn<N8nEngineClient['getExecution']>(),
    stopExecution: vi.fn<N8nEngineClient['stopExecution']>().mockImplementation(async () => {
      snapshot.status = 'canceled'
      return snapshot
    }),
    retryExecution: vi
      .fn<N8nEngineClient['retryExecution']>()
      .mockResolvedValue({ ...snapshot, id: '2' }),
    resumeBusinessApproval: vi.fn<N8nEngineClient['resumeBusinessApproval']>()
  }
  return {
    snapshot,
    identities,
    items,
    itemFor,
    host,
    client,
    owner: new N8nExecutionControlOwner(client, host, 'engine')
  }
}

describe('original n8n multi Agent execution controls', () => {
  it('projects both renamed original task stages rather than only the first task', async () => {
    const f = fixture()
    f.itemFor('review').status = 'working'
    const result = await f.owner.read('1')
    expect(result.nativeTasks).toEqual(
      f.identities.map((identity) => ({
        identityKey: JSON.stringify(identity),
        nodeId: identity.nodeId,
        managedAgentId: identity.managedAgentId,
        task: {
          state: 'known',
          id: `${identity.nodeId}-item`,
          managedAgentId: identity.managedAgentId,
          status: f.itemFor(identity.nodeId).status
        }
      }))
    )
    expect(result.nativeTask).toMatchObject({ id: 'review-item', status: 'working' })
    await expect(f.owner.retry('1', false)).rejects.toThrow('retry_unverifiable')
    expect(f.client.retryExecution).not.toHaveBeenCalled()
  })
  it.each(['unknown', 'unverifiable'] as const)(
    'keeps a later %s task from authorizing cancel or retry',
    async (state) => {
      const f = fixture()
      if (state === 'unknown') {
        f.itemFor('review').status = 'unknown'
      } else {
        f.host.readTask.mockImplementation(async (identity) =>
          N8nAgentTaskIdentitySchema.parse(identity).nodeId === 'review' ? null : f.itemFor('draft')
        )
      }
      await expect(f.owner.cancel('1')).rejects.toThrow('cancel_unverifiable')
      await expect(f.owner.retry('1', false)).rejects.toThrow('retry_unverifiable')
      expect(f.host.cancelTask).not.toHaveBeenCalled()
      expect(f.host.retryTask).not.toHaveBeenCalled()
      expect(f.client.stopExecution).not.toHaveBeenCalled()
      expect(f.client.retryExecution).not.toHaveBeenCalled()
    }
  )
  it('requeues the original not-sent task before retrying its failed polling node', async () => {
    const f = fixture()
    const failed = f.itemFor('review')
    failed.status = 'failed'
    failed.failureKind = 'not_sent'
    f.client.retryExecution.mockImplementation(async () => {
      expect(failed.status).toBe('queued')
      expect(f.itemFor('draft').status).toBe('completed')
      return { ...f.snapshot, id: '2' }
    })

    await f.owner.retry('1', false)

    expect(f.host.retryTask).toHaveBeenCalledExactlyOnceWith({
      ...f.identities[1],
      itemId: failed.id
    })
    expect(f.client.retryExecution).toHaveBeenCalledExactlyOnceWith('1', false)
    expect(failed.binding).toMatchObject({ sessionId: 'review', managedAgentId: 'review-agent' })
  })
  it('keeps the original execution identity when retrying a retryOf execution', async () => {
    const f = fixture()
    f.snapshot.id = '38'
    f.snapshot.retryOf = '1'
    f.client.getExecution.mockResolvedValue({ ...f.snapshot, id: '1', retryOf: undefined })
    const failed = f.itemFor('review')
    failed.status = 'failed'
    failed.failureKind = 'not_sent'

    await f.owner.retry('38', false)

    expect(f.host.retryTask).toHaveBeenCalledExactlyOnceWith({
      ...f.identities[1],
      executionId: '1',
      itemId: failed.id
    })
    expect(f.client.retryExecution).toHaveBeenCalledExactlyOnceWith('38', false)
  })
  it.each(['completed', 'interrupted', 'cancelled', 'failed'] as const)(
    'does not requeue an already sent %s task',
    async (status) => {
      const f = fixture()
      const item = f.itemFor('review')
      item.status = status
      item.turnId = 'original-native-turn'
      if (status === 'failed') {
        item.failureKind = 'execution'
      }

      await f.owner.retry('1', false)

      expect(f.host.retryTask).not.toHaveBeenCalled()
      expect(f.client.retryExecution).toHaveBeenCalledExactlyOnceWith('1', false)
    }
  )
  it('rejects a not-sent retry when its native control owner is unavailable', async () => {
    const f = fixture()
    const item = f.itemFor('review')
    item.status = 'failed'
    item.failureKind = 'not_sent'
    const owner = new N8nExecutionControlOwner(
      f.client,
      { readTask: f.host.readTask, cancelTask: f.host.cancelTask },
      'engine'
    )

    await expect(owner.retry('1', false)).rejects.toThrow('n8n_native_task_retry_unavailable')

    expect(f.client.retryExecution).not.toHaveBeenCalled()
  })
  it('cancels every live accepted item even while the first abort awaits a terminal receipt', async () => {
    const f = fixture()
    f.snapshot.status = 'running'
    for (const item of f.items) {
      item.status = 'working'
    }
    const result = await f.owner.cancel('1')
    expect(f.host.cancelTask.mock.calls.map(([identity]) => identity)).toEqual(f.identities)
    expect(result.cancellationPending).toBe(true)
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it('still requests cancellation of the remaining known tasks when one original abort fails', async () => {
    const f = fixture()
    for (const item of f.items) {
      item.status = 'working'
    }
    f.host.cancelTask.mockImplementation(async (input) => {
      const identity = N8nAgentTaskIdentitySchema.parse(input)
      if (identity.nodeId === 'draft') {
        throw new Error('Original host abort failed')
      }
      return f.itemFor(identity.nodeId)
    })
    await expect(f.owner.cancel('1')).rejects.toThrow('Original host abort failed')
    expect(f.host.cancelTask.mock.calls.map(([identity]) => identity)).toEqual(f.identities)
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it('reads every item and frame of a native stage without treating unrelated output as native identity', async () => {
    const f = fixture()
    const frames = f.snapshot.data?.resultData.runData
    if (!frames) {
      throw new Error('Missing run data')
    }
    frames['draft identity'] = [{ data: { main: [null, f.identities.map((json) => ({ json }))] } }]
    delete frames['review identity']
    f.snapshot.workflowData.nodes.push({
      name: 'Unrelated data',
      type: 'n8n-nodes-base.noOp',
      parameters: {}
    })
    frames['Unrelated data'] = [{ data: { main: [[{ json: { managedAgentId: 'foreign' } }]] } }]
    expect((await f.owner.read('1')).nativeTasks).toHaveLength(2)
    expect(f.host.readTask.mock.calls.map(([identity]) => identity)).toEqual(f.identities)
  })
  it('does not silently discard a corrupt later native identity before cancellation', async () => {
    const f = fixture()
    const frames = f.snapshot.data?.resultData.runData
    if (!frames) {
      throw new Error('Missing run data')
    }
    frames['review identity'] = [{ data: { main: [[{ json: { nodeId: 'review' } }]] } }]
    await expect(f.owner.cancel('1')).rejects.toThrow()
    expect(f.host.cancelTask).not.toHaveBeenCalled()
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it('stops the original workflow only after all live native items confirm interruption', async () => {
    const f = fixture()
    f.snapshot.status = 'running'
    for (const item of f.items) {
      item.status = 'working'
    }
    f.host.cancelTask.mockImplementation(async (identity) => {
      const item = f.itemFor(N8nAgentTaskIdentitySchema.parse(identity).nodeId)
      item.status = 'interrupted'
      return item
    })
    expect((await f.owner.cancel('1')).cancellationPending).toBe(false)
    expect(f.client.stopExecution).toHaveBeenCalledExactlyOnceWith('1')
  })
  it.each(['read', 'cancel', 'retry'] as const)(
    'checks the later engine namespace before %s reaches a native owner',
    async (operation) => {
      const f = fixture()
      const frames = f.snapshot.data?.resultData.runData
      if (!frames) {
        throw new Error('Missing run data')
      }
      frames['review identity'] = [
        { data: { main: [[{ json: { ...f.identities[1], engineConnectionId: 'foreign' } }]] } }
      ]
      await expect(
        operation === 'retry' ? f.owner.retry('1', false) : f.owner[operation]('1')
      ).rejects.toThrow('engine_mismatch')
      expect(f.host.readTask).not.toHaveBeenCalled()
      expect(f.host.cancelTask).not.toHaveBeenCalled()
    }
  )
  it('verifies every saved native retry lineage before acting on the first task', async () => {
    const f = fixture()
    const frames = f.snapshot.data?.resultData.runData
    if (!frames) {
      throw new Error('Missing run data')
    }
    frames['review identity'] = [
      { data: { main: [[{ json: { ...f.identities[1], executionId: 'foreign' } }]] } }
    ]
    await expect(f.owner.cancel('1')).rejects.toThrow('execution_identity_unverifiable')
    expect(f.host.cancelTask).not.toHaveBeenCalled()
  })
  it('does not invent a missing future stage task and deduplicates repeated saved identities', async () => {
    const f = fixture()
    const frames = f.snapshot.data?.resultData.runData
    if (!frames) {
      throw new Error('Missing run data')
    }
    delete frames['review identity']
    frames['draft identity'] = [frames['draft identity'][0], frames['draft identity'][0]]
    expect((await f.owner.read('1')).nativeTasks).toHaveLength(1)
    expect(f.host.readTask).toHaveBeenCalledTimes(1)
  })
  it('keeps a newly observed live task visible after stopping n8n instead of fabricating cancellation', async () => {
    const f = fixture()
    f.snapshot.status = 'running'
    f.client.stopExecution.mockImplementation(async () => {
      f.snapshot.status = 'canceled'
      f.itemFor('review').status = 'working'
      return f.snapshot
    })
    const result = await f.owner.cancel('1')
    expect(result.nativeTask).toMatchObject({ id: 'review-item', status: 'working' })
    expect(result.cancellationPending).toBe(true)
  })
})
