import { describe, expect, it, vi } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { N8nExecutionControlOwner } from './n8n-execution-controls'

function fixture() {
  const identity = {
    executionId: '1',
    nodeId: 'native',
    requestId: 'first',
    managedAgentId: 'existing'
  }
  const snapshot: N8nExecutionSnapshot & { data: NonNullable<N8nExecutionSnapshot['data']> } = {
    id: '1',
    workflowId: 'flow',
    status: 'waiting',
    mode: 'manual',
    startedAt: null,
    stoppedAt: null,
    workflowData: {
      nodes: [
        { name: 'Native task identity', type: 'n8n-nodes-base.set', parameters: {} },
        {
          name: 'Human approval',
          type: 'n8n-nodes-base.wait',
          parameters: { resume: 'webhook', httpMethod: 'POST' }
        }
      ]
    },
    data: {
      resultData: {
        lastNodeExecuted: 'Human approval',
        runData: {
          'Native task identity': [{ data: { main: [[{ json: identity }]] } }],
          'Human approval': [
            {
              metadata: {
                resumeUrl: 'https://engine.example/webhook-waiting/1?signature=engine-signed'
              }
            }
          ]
        }
      }
    }
  }
  const item: NativeChatQueueItem = {
    id: 'accepted-item',
    hostKey: 'local',
    binding: {
      agent: 'codex',
      sessionId: 'original',
      managedAgentId: 'existing',
      cwd: '/original'
    },
    idempotencyKey: 'accepted',
    text: 'Task',
    status: 'completed',
    createdAt: '',
    updatedAt: ''
  }
  const client = {
    getExecutionSnapshot: vi
      .fn<N8nEngineClient['getExecutionSnapshot']>()
      .mockImplementation(async () => snapshot),
    getExecution: vi.fn<N8nEngineClient['getExecution']>(),
    retryExecution: vi
      .fn<N8nEngineClient['retryExecution']>()
      .mockResolvedValue({ ...snapshot, id: 'retry', status: 'new', retryOf: '1' }),
    stopExecution: vi.fn<N8nEngineClient['stopExecution']>().mockImplementation(async () => {
      snapshot.status = 'canceled'
      return snapshot
    }),
    resumeBusinessApproval: vi
      .fn<N8nEngineClient['resumeBusinessApproval']>()
      .mockResolvedValue(undefined)
  }
  const host = {
    readTask: vi.fn<N8nNativeHost['readTask']>().mockImplementation(async () => item),
    cancelTask: vi.fn<N8nNativeHost['cancelTask']>().mockImplementation(async () => item)
  }
  return {
    snapshot,
    item,
    client,
    host,
    identity,
    owner: new N8nExecutionControlOwner(client, host)
  }
}
describe('n8n execution controls retain original owners', () => {
  it('refuses an old page decision after the waiting checkpoint changes', async () => {
    const f = fixture()
    const first = await f.owner.read('1')
    expect(first.businessApprovalRef).toMatch(/^sha256:[a-f0-9]{64}$/)
    const next = 'preview: Human approval'
    f.snapshot.workflowData.nodes.push({
      name: next,
      type: 'n8n-nodes-base.wait',
      parameters: { resume: 'webhook', httpMethod: 'POST' }
    })
    f.snapshot.data.resultData.lastNodeExecuted = next
    f.snapshot.data.resultData.runData![next] = [
      {
        metadata: {
          resumeUrl: 'https://engine.example/webhook-waiting/1?signature=next'
        }
      }
    ]
    const current = await f.owner.read('1')
    expect(current.businessApprovalRef).not.toBe(first.businessApprovalRef)
    await expect(f.owner.decide('1', 'approved', first.businessApprovalRef)).rejects.toThrow(
      'n8n_business_approval_ref_mismatch'
    )
    await expect(f.owner.decide('1', 'rejected')).rejects.toThrow(
      'n8n_business_approval_ref_required'
    )
    expect(f.client.resumeBusinessApproval).not.toHaveBeenCalled()
    await f.owner.decide('1', 'approved', current.businessApprovalRef)
    expect(f.client.resumeBusinessApproval).toHaveBeenCalledOnce()
    expect(JSON.stringify(current)).not.toContain('signature')
  })
  it('requires a new page reference when the same checkpoint is reached again', async () => {
    const f = fixture()
    const before = await f.owner.read('1')
    const frames = f.snapshot.data.resultData.runData?.['Human approval']
    if (!frames?.[0]) {
      throw new Error('fixture frame missing')
    }
    frames.push(frames[0])
    const next = await f.owner.read('1')
    expect(next.businessApprovalRef).not.toBe(before.businessApprovalRef)
    await expect(f.owner.decide('1', 'rejected', before.businessApprovalRef)).rejects.toThrow(
      'n8n_business_approval_ref_mismatch'
    )
    expect(f.client.resumeBusinessApproval).not.toHaveBeenCalled()
  })
  it('resumes only the currently waiting named stage, keeping both original gate receipts', async () => {
    const f = fixture()
    f.snapshot.workflowData.nodes = f.snapshot.workflowData.nodes.filter(
      (node) => node.name !== 'Human approval'
    )
    const runData = f.snapshot.data.resultData.runData
    if (!runData) {
      throw new Error('fixture_run_data_missing')
    }
    for (const label of ['design-table', 'preview']) {
      const name = `${label}: Human approval`
      const resumeUrl = `https://engine.example/webhook-waiting/1?signature=${label}`
      f.snapshot.workflowData.nodes.push({
        name,
        type: 'n8n-nodes-base.wait',
        notes: `Human confirmation: ${label}`,
        parameters: { resume: 'webhook', httpMethod: 'POST' }
      })
      runData[name] = [{ metadata: { resumeUrl } }]
      f.snapshot.data.resultData.lastNodeExecuted = name
      expect(await f.owner.read('1')).toMatchObject({
        businessApproval: true,
        businessApprovalPrompt: `Human confirmation: ${label}`
      })
      await f.owner.decide('1', 'approved', (await f.owner.read('1')).businessApprovalRef)
      expect(f.client.resumeBusinessApproval).toHaveBeenLastCalledWith('1', resumeUrl, 'approved', {
        approvalRef: (await f.owner.read('1')).businessApprovalRef
      })
    }
    expect(Object.keys(runData)).toContain('design-table: Human approval')
    f.snapshot.data.resultData.lastNodeExecuted = 'Await native receipt'
    expect((await f.owner.read('1')).businessApproval).toBe(false)
    await expect(f.owner.decide('1', 'approved')).rejects.toThrow('not_waiting')
    expect(f.client.resumeBusinessApproval).toHaveBeenCalledTimes(2)
  })
  it.each(['error', 'crashed', 'canceled', 'success'])(
    'cancels the still-live native task after n8n is %s without rewriting that receipt',
    async (status) => {
      const f = fixture()
      f.snapshot.status = status
      f.item.status = 'working'
      const pending = await f.owner.cancel('1')
      expect(f.host.cancelTask).toHaveBeenCalledWith(f.identity)
      expect(pending.cancellationPending).toBe(true)
      expect(pending.execution.status).toBe(status)
      expect(f.client.stopExecution).not.toHaveBeenCalled()
      f.item.status = 'interrupted'
      const settled = await f.owner.read('1')
      expect(settled.cancellationPending).toBe(false)
      expect(settled.nativeTask).toMatchObject({ state: 'known', status: 'interrupted' })
      expect(settled.execution.status).toBe(status)
    }
  )
  it('accepts a confirmed native interruption after n8n error without stopping n8n again', async () => {
    const f = fixture()
    f.snapshot.status = 'error'
    f.item.status = 'submitted'
    f.host.cancelTask.mockImplementation(async () => {
      f.item.status = 'interrupted'
      return f.item
    })
    const result = await f.owner.cancel('1')
    expect(f.host.cancelTask).toHaveBeenCalledWith(f.identity)
    expect(result.cancellationPending).toBe(false)
    expect(result.nativeTask).toMatchObject({ state: 'known', status: 'interrupted' })
    expect(result.execution.status).toBe('error')
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it.each(['unknown', 'unverifiable'])(
    'refuses cancellation after n8n error when the native task is %s',
    async (state) => {
      const f = fixture()
      f.snapshot.status = 'error'
      if (state === 'unknown') {
        f.item.status = 'unknown'
      } else {
        f.host.readTask.mockRejectedValue(new Error('disconnected'))
      }
      await expect(f.owner.cancel('1')).rejects.toThrow('unverifiable')
      expect(f.host.cancelTask).not.toHaveBeenCalled()
      expect(f.client.stopExecution).not.toHaveBeenCalled()
    }
  )
  it.each(['completed', 'interrupted', 'cancelled', 'failed'] as const)(
    'does not cancel an already %s native task after n8n error',
    async (status) => {
      const f = fixture()
      f.snapshot.status = 'error'
      f.item.status = status
      const result = await f.owner.cancel('1')
      expect(result.cancellationPending).toBe(false)
      expect(result.execution.status).toBe('error')
      expect(f.host.cancelTask).not.toHaveBeenCalled()
      expect(f.client.stopExecution).not.toHaveBeenCalled()
    }
  )
  it('reads verified legacy aliases without rewriting the admitted identity', async () => {
    const f = fixture()
    const frame = f.snapshot.data.resultData.runData?.['Native task identity']?.[0]
    if (!frame) {
      throw new Error('fixture identity missing')
    }
    const original = { ...f.identity, engineConnectionId: 'legacy-a' }
    frame.data = { main: [[{ json: original }]] }
    const verify = vi.fn().mockResolvedValue(['stable-a', 'legacy-a'])
    const owner = new N8nExecutionControlOwner(f.client, f.host, verify)
    await owner.read('1')
    expect(f.host.readTask).toHaveBeenCalledWith(original)
    verify.mockResolvedValue(['stable-b', 'legacy-b'])
    await expect(owner.cancel('1')).rejects.toThrow('n8n_execution_engine_mismatch')
    expect(f.host.cancelTask).not.toHaveBeenCalled()
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it.each(['unknown', 'queued', 'dispatching', 'submitted', 'working'] as const)(
    'does not retry a workflow error while the original native task is %s',
    async (status) => {
      const f = fixture()
      f.snapshot.status = 'error'
      f.item.status = status
      await expect(f.owner.retry('1', false)).rejects.toThrow('n8n_native_task_retry_unverifiable')
      expect(f.client.retryExecution).not.toHaveBeenCalled()
    }
  )
  it.each(['completed', 'interrupted', 'cancelled', 'failed'] as const)(
    'retries through the public owner after the original native task confirms %s',
    async (status) => {
      const f = fixture()
      f.snapshot.status = 'error'
      f.item.status = status
      await expect(f.owner.retry('1', false)).resolves.toMatchObject({ id: 'retry' })
      expect(f.client.retryExecution).toHaveBeenCalledExactlyOnceWith('1', false)
      expect(f.host.cancelTask).not.toHaveBeenCalled()
    }
  )
  it('refuses retry when the native host is disconnected or its identity is not saved', async () => {
    const f = fixture()
    f.snapshot.status = 'error'
    f.host.readTask.mockRejectedValue(new Error('disconnected'))
    await expect(f.owner.retry('1', false)).rejects.toThrow('n8n_native_task_retry_unverifiable')
    f.snapshot.data.resultData.runData = {}
    await expect(f.owner.retry('1', false)).rejects.toThrow('n8n_native_task_retry_unverifiable')
    expect(f.client.retryExecution).not.toHaveBeenCalled()
  })
  it('allows an ordinary failed n8n workflow to retry without an Agent host', async () => {
    const f = fixture()
    f.snapshot.status = 'error'
    f.snapshot.workflowData.nodes = []
    f.snapshot.data.resultData.runData = {}
    await expect(new N8nExecutionControlOwner(f.client).retry('1', true)).resolves.toMatchObject({
      id: 'retry'
    })
    expect(f.client.retryExecution).toHaveBeenCalledExactlyOnceWith('1', true)
  })
  it('keeps a native retry on the admitted workflow definition rather than loading a changed definition', async () => {
    const f = fixture()
    f.snapshot.status = 'error'
    await expect(f.owner.retry('1', true)).rejects.toThrow(
      'n8n_native_task_retry_definition_changed'
    )
    expect(f.client.retryExecution).not.toHaveBeenCalled()
  })
  it('stops n8n after a failed native item is cancelled by the original queue owner', async () => {
    const f = fixture()
    f.item.status = 'failed'
    expect((await f.owner.cancel('1')).execution.status).toBe('canceled')
    expect(f.client.stopExecution).toHaveBeenCalledExactlyOnceWith('1')
  })
  it('refuses retry of a non-error execution and a foreign engine namespace', async () => {
    const f = fixture()
    await expect(f.owner.retry('1', false)).rejects.toThrow('n8n_execution_not_retryable')
    const frame = f.snapshot.data.resultData.runData?.['Native task identity']?.[0]
    if (!frame) {
      throw new Error('fixture identity missing')
    }
    frame.data = { main: [[{ json: { ...f.identity, engineConnectionId: 'engine-a' } }]] }
    f.snapshot.status = 'error'
    await expect(
      new N8nExecutionControlOwner(f.client, f.host, 'engine-b').retry('1', false)
    ).rejects.toThrow('n8n_execution_engine_mismatch')
    expect(f.client.retryExecution).not.toHaveBeenCalled()
  })
  it.each(['read', 'cancel', 'decide'] as const)(
    'refuses %s from an execution carrying another engine namespace before native controls',
    async (operation) => {
      const f = fixture()
      const frame = f.snapshot.data.resultData.runData?.['Native task identity']?.[0]
      if (!frame) {
        throw new Error('fixture identity missing')
      }
      frame.data = { main: [[{ json: { ...f.identity, engineConnectionId: 'engine-a' } }]] }
      const owner = new N8nExecutionControlOwner(f.client, f.host, 'engine-b')
      await expect(
        operation === 'decide' ? owner.decide('1', 'approved') : owner[operation]('1')
      ).rejects.toThrow('n8n_execution_engine_mismatch')
      expect(f.host.readTask).not.toHaveBeenCalled()
      expect(f.host.cancelTask).not.toHaveBeenCalled()
      expect(f.client.resumeBusinessApproval).not.toHaveBeenCalled()
      expect(f.client.stopExecution).not.toHaveBeenCalled()
    }
  )
  it('keeps a starting execution without saved data unverifiable until n8n persists its frame', async () => {
    const f = fixture()
    f.client.getExecutionSnapshot.mockResolvedValue({
      ...f.snapshot,
      data: undefined,
      status: 'running'
    })
    const result = await f.owner.read('1')
    expect(result.nativeTask).toEqual({ state: 'unverifiable' })
    expect(result.businessApproval).toBe(false)
    await expect(f.owner.cancel('1')).rejects.toThrow('unverifiable')
    expect(f.host.cancelTask).not.toHaveBeenCalled()
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it.each(['approved', 'rejected'] as const)(
    'resumes the actual signed wait for %s without declaring a terminal outcome',
    async (decision) => {
      const f = fixture()
      const result = await f.owner.decide(
        '1',
        decision,
        (await f.owner.read('1')).businessApprovalRef
      )
      expect(f.client.resumeBusinessApproval).toHaveBeenCalledWith(
        '1',
        'https://engine.example/webhook-waiting/1?signature=engine-signed',
        decision,
        { approvalRef: result.businessApprovalRef }
      )
      expect(result.execution.status).toBe('waiting')
      expect(JSON.stringify(result)).not.toContain('signature')
      expect(f.host.cancelTask).not.toHaveBeenCalled()
    }
  )
  it('refuses a timing wait or completed gate instead of inventing an approval URL', async () => {
    const f = fixture()
    f.snapshot.data.resultData.lastNodeExecuted = 'Await native receipt'
    await expect(f.owner.decide('1', 'approved')).rejects.toThrow('not_waiting')
    f.snapshot.data.resultData.lastNodeExecuted = 'Human approval'
    f.snapshot.status = 'success'
    await expect(f.owner.decide('1', 'approved')).rejects.toThrow('not_waiting')
    expect(f.client.resumeBusinessApproval).not.toHaveBeenCalled()
  })
  it('keeps n8n active while an abort request awaits the original native terminal event', async () => {
    const f = fixture()
    f.snapshot.status = 'running'
    f.item.status = 'working'
    const result = await f.owner.cancel('1')
    expect(result.cancellationPending).toBe(true)
    expect(result.execution.status).toBe('running')
    expect(f.host.cancelTask).toHaveBeenCalledWith(f.identity)
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it('stops through n8n only after the original native owner confirms interruption', async () => {
    const f = fixture()
    f.item.status = 'interrupted'
    const result = await f.owner.cancel('1')
    expect(result.execution.status).toBe('canceled')
    expect(f.client.stopExecution).toHaveBeenCalledWith('1')
  })
  it('does not stop n8n when native cancellation is unverifiable', async () => {
    const f = fixture()
    f.host.cancelTask.mockRejectedValue(new Error('n8n_agent_task_cancel_unverifiable'))
    f.host.readTask.mockRejectedValue(new Error('disconnected'))
    expect((await f.owner.read('1')).nativeTask).toEqual({ state: 'unverifiable' })
    await expect(f.owner.cancel('1')).rejects.toThrow('unverifiable')
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it('treats missing native frames as unverifiable rather than a no-Agent flow', async () => {
    const f = fixture()
    f.snapshot.data.resultData.runData = {}
    expect((await f.owner.read('1')).nativeTask).toEqual({ state: 'unverifiable' })
    await expect(f.owner.cancel('1')).rejects.toThrow('unverifiable')
    expect(f.host.cancelTask).not.toHaveBeenCalled()
    expect(f.client.stopExecution).not.toHaveBeenCalled()
  })
  it('verifies retry ancestry before controlling the persisted first execution identity', async () => {
    const f = fixture()
    f.snapshot.id = '3'
    f.snapshot.retryOf = '2'
    f.client.getExecution
      .mockResolvedValueOnce({ ...f.snapshot, id: '2', retryOf: '1' })
      .mockResolvedValueOnce({ ...f.snapshot, id: '1', retryOf: null })
    await f.owner.read('3')
    expect(f.host.readTask).toHaveBeenCalledWith(f.identity)
    f.client.getExecution.mockResolvedValue({ ...f.snapshot, id: '2', workflowId: 'foreign' })
    f.host.cancelTask.mockClear()
    await expect(f.owner.cancel('3')).rejects.toThrow('identity_unverifiable')
    expect(f.host.cancelTask).not.toHaveBeenCalled()
  })
  it('stops a workflow without Studio Agent nodes solely through the public n8n owner', async () => {
    const f = fixture()
    f.snapshot.workflowData.nodes = []
    f.snapshot.data.resultData.runData = {}
    expect((await f.owner.cancel('1')).nativeTask).toEqual({ state: 'none' })
    expect(f.host.cancelTask).not.toHaveBeenCalled()
    expect(f.client.stopExecution).toHaveBeenCalledWith('1')
  })
})
