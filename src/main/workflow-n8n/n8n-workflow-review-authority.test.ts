import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reviewAuthorityFixture } from './n8n-review-authority.fixture'
import { completeReviewFixture } from './n8n-review-output.fixture'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import { WorkflowReviewExecutionRouter } from '../workflow/workflow-review-execution-router'
import { readN8nReviewDispatchTransport } from './n8n-review-dispatch-transport'

const fixtures: ReturnType<typeof reviewAuthorityFixture>[] = []

it('keeps review status/history passive and prepares callbacks at the actual dispatch boundary', async () => {
  const f = fixture()
  const ensureCallbackReady = vi.fn(async () => {})
  f.runtime.host.ensureCallbackReady = ensureCallbackReady
  f.authority.list()
  f.runtime.connection.status()
  expect(ensureCallbackReady).not.toHaveBeenCalled()
  await readN8nReviewDispatchTransport(f.runtime, false)
  expect(ensureCallbackReady).toHaveBeenCalledOnce()
})
afterEach(() => {
  for (const f of fixtures.splice(0)) {
    f.close()
    const path = f.agents[0]?.workspacePath
    if (path) {
      rmSync(path, { recursive: true, force: true })
    }
  }
})
function fixture(attach = true) {
  const f = reviewAuthorityFixture(attach)
  fixtures.push(f)
  return f
}

describe('production review dispatch through the original n8n engine owner', () => {
  it('publishes and triggers one frozen version without calling the legacy review writer', async () => {
    const f = fixture()
    const start = vi.spyOn(f.authority, 'startPrepared')
    const dispatched = await f.dispatcher.dispatch(f.call).catch(async (error) => {
      await start.mock.results[0]?.value
      throw error
    })
    expect(f.startPrepared).not.toHaveBeenCalled()
    const launch = f.kernel.getN8nReviewLaunch(dispatched.workflowRunId)
    expect(launch).toMatchObject({
      execution: {
        engineConnectionId: 'engine',
        workflowId: 'original-flow',
        executionId: 'original-execution'
      }
    })
    expect(f.authority.get(dispatched.workflowRunId)).toMatchObject({
      executionAuthority: 'n8n',
      status: 'running'
    })
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('dispatched')
    expect(
      f.request.mock.calls.filter(
        ([url, options]) =>
          options?.method === 'POST' && new URL(String(url)).pathname.startsWith('/webhook/')
      )
    ).toHaveLength(1)
  })

  it('leaves the intent pending if the n8n runtime is unavailable before claim', async () => {
    const f = fixture(false)
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow('n8n_review_runtime_unavailable')
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('pending')
    expect(f.kernel.listN8nReviewLaunches()).toEqual([])
    expect(f.startPrepared).not.toHaveBeenCalled()
  })

  it.each(['claude', 'grok', 'hermes', 'openclaw'] as const)(
    'freezes %s through the common native binding contract alongside Codex',
    async (system) => {
      const f = fixture()
      const reviewer = f.agents.find((agent) => agent.id === 'reviewer')!
      reviewer.system = system
      f.adapters.set(system, f.adapter)
      const dispatched = await f.dispatcher.dispatch(f.call)
      expect(
        f.kernel
          .getN8nReviewLaunch(dispatched.workflowRunId)
          ?.targets.find((target) => target.role === 'reviewer')?.binding.agent
      ).toBe(system)
    }
  )

  it('refuses a missing output plane before claim and refuses changed engine or original origin without resending', async () => {
    const f = fixture()
    f.state.outputAvailable = false
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow('n8n_review_runtime_unavailable')
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('pending')
    f.state.outputAvailable = true
    const { workflowRunId } = await f.dispatcher.dispatch(f.call)
    f.state.engineId = 'different-original-engine'
    await expect(f.authority.refresh(workflowRunId)).rejects.toThrow('n8n_review_engine_changed')
    expect(f.authority.get(workflowRunId)?.status).toBe('running')
    f.state.engineId = 'engine'
    f.state.corruptOrigin = true
    await expect(f.authority.refresh(workflowRunId)).rejects.toThrow(
      'n8n_review_execution_mismatch'
    )
    f.state.corruptOrigin = false
    f.state.versionId = '22222222-2222-4222-8222-222222222222'
    await expect(f.authority.refresh(workflowRunId)).rejects.toThrow(
      'n8n_review_execution_mismatch'
    )
    expect(
      f.request.mock.calls.filter(
        ([url, options]) =>
          options?.method === 'POST' && new URL(String(url)).pathname.startsWith('/webhook/')
      )
    ).toHaveLength(1)
  })

  it('routes historical reads and cancellation to their original owner, and refuses duplicate owners', async () => {
    const f = fixture()
    const { workflowRunId } = await f.dispatcher.dispatch(f.call)
    const current = f.authority.get(workflowRunId)!
    const old: WorkflowRunRecord = {
      ...current,
      workflowRunId: 'old-run',
      executionAuthority: 'native_orchestration' as const,
      n8nExecution: undefined
    }
    const native = {
      get: vi.fn((id: string) => (id === 'old-run' ? old : null)),
      list: () => [old],
      getExecutionIdentity: () => null,
      getNodeExecutionIdentity: () => null,
      cancel: vi.fn(async () => old)
    }
    const router = new WorkflowReviewExecutionRouter(f.kernel, f.authority, native)
    expect(router.list()).toHaveLength(2)
    expect(router.get('old-run')).toEqual(old)
    expect(router.get(workflowRunId)).toEqual(current)
    expect(router.getExecutionIdentity(workflowRunId)?.n8nExecution?.executionId).toBe(
      'original-execution'
    )
    expect(router.getNodeExecutionIdentity(workflowRunId, 'executor')).toBeNull()
    await router.cancel({ workflowRunId: 'old-run', actorId: 'operator' })
    expect(native.cancel).toHaveBeenCalledTimes(1)
    const cancel = vi.spyOn(f.authority, 'cancel').mockResolvedValue(current)
    await router.cancel({ workflowRunId, actorId: 'operator' })
    expect(cancel).toHaveBeenCalledTimes(1)
    native.get.mockReturnValue(current)
    expect(() => router.get(workflowRunId)).toThrow('workflow_execution_authority_conflict')
    native.list = () => [current]
    expect(() => router.list()).toThrow('workflow_execution_authority_conflict')
  })

  it('reads the original execution after the bridge listener moves or stops, without widening admission', async () => {
    const f = fixture()
    const { workflowRunId } = await f.dispatcher.dispatch(f.call)
    const status = f.runtime.host.status
    f.runtime.host.status = () => ({
      ...status(),
      running: false,
      bridgeUrl: 'http://127.0.0.1:9999'
    })
    await expect(f.authority.refresh(workflowRunId)).resolves.toMatchObject({
      n8nExecution: { executionId: 'original-execution' },
      status: 'running'
    })
    const launch = f.kernel.getN8nReviewLaunch(workflowRunId)!
    await expect(
      f.authority.verifyAdmission({
        executionId: 'original-execution',
        engineConnectionId: 'engine',
        nodeId: 'executor',
        requestId: 'first',
        managedAgentId: 'executor',
        text: 'task',
        reviewOrigin: { intentId: launch.intentId, workflowRunId }
      })
    ).rejects.toThrow('n8n_review_runtime_unavailable')
  })

  it('recovers a lost acknowledgement by reading the original execution without triggering twice', async () => {
    const f = fixture()
    f.state.failAcknowledgement = true
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
      'room_review_round_reconcile_required'
    )
    const intent = f.kernel.getWorkflowReviewIntent('intent')
    if (!intent?.workflowRunId) {
      throw new Error('fixture claim missing')
    }
    expect(intent.status).toBe('uncertain')
    expect(f.kernel.getN8nReviewLaunch(intent.workflowRunId)?.triggerRequestedAt).toBeDefined()
    await f.authority.refresh(intent.workflowRunId)
    expect(f.dispatcher.reconcile('intent').status).toBe('dispatched')
    await f.dispatcher.dispatch(f.call)
    expect(
      f.request.mock.calls.filter(
        ([url, options]) =>
          options?.method === 'POST' && new URL(String(url)).pathname.startsWith('/webhook/')
      )
    ).toHaveLength(1)
  })

  it('verifies the protected original origin and freezes target binding instead of mutable Agent settings', async () => {
    const f = fixture()
    const dispatched = await f.dispatcher.dispatch(f.call)
    const launch = f.kernel.getN8nReviewLaunch(dispatched.workflowRunId)
    const task = launch?.definition.nodes.find((node) => node.id === 'executor')?.task
    if (!launch || !task) {
      throw new Error('fixture task missing')
    }
    const request = {
      executionId: 'original-execution',
      engineConnectionId: 'engine',
      nodeId: 'executor',
      requestId: 'first',
      managedAgentId: 'executor',
      text: task.prompt.split('{{roundInput}}').join(JSON.stringify(launch.roundInput)),
      reviewOrigin: { intentId: 'intent', workflowRunId: dispatched.workflowRunId }
    }
    const original = await f.authority.verifyAdmission(request)
    f.agents[1]!.providerSession = { key: 'session_id', id: 'changed-session' }
    expect((await f.authority.verifyAdmission(request)).binding).toEqual(original.binding)
    await expect(
      f.authority.verifyAdmission({ ...request, engineConnectionId: 'other' })
    ).rejects.toThrow('n8n_review_execution_mismatch')
    await expect(
      f.authority.verifyAdmission({ ...request, managedAgentId: 'reviewer' })
    ).rejects.toThrow('n8n_review_target_mismatch')
    await expect(f.authority.verifyAdmission({ ...request, text: 'changed' })).rejects.toThrow(
      'n8n_review_prompt_mismatch'
    )
  })

  it('does not certify an engine success without completed original native output receipts', async () => {
    const f = fixture()
    const dispatched = await f.dispatcher.dispatch(f.call)
    f.state.status = 'success'
    await f.authority.refresh(dispatched.workflowRunId)
    expect(f.authority.get(dispatched.workflowRunId)?.status).toBe('running')
    expect(f.authority.getNodeExecutionIdentity(dispatched.workflowRunId, 'executor')).toBeNull()
  })

  it('reads successor review output with its actual execution and frozen original admission', async () => {
    const f = fixture()
    const { workflowRunId } = await f.dispatcher.dispatch(f.call)
    const launch = f.kernel.getN8nReviewLaunch(workflowRunId)!
    const items: NativeChatQueueItem[] = []
    const draft = { title: 'successor draft' }
    const executorTask = launch.definition.nodes.find((node) => node.id === 'executor')!.task!
    const reviewerTask = launch.definition.nodes.find((node) => node.id === 'reviewer')!.task!
    const executorText = executorTask.prompt
      .split('{{roundInput}}')
      .join(JSON.stringify(launch.roundInput))
    const executor = await completeReviewFixture(
      f,
      workflowRunId,
      'executor',
      executorText,
      draft,
      items,
      '',
      true
    )
    const identity = f.authority.getNodeExecutionIdentity(workflowRunId, 'executor')
    expect(identity).toMatchObject({
      taskId: executor.item.id,
      completion: {
        dispatchId: executor.item.id,
        turnId: executor.item.turnId,
        inputReceipt: { taskId: executor.item.id, dispatchId: executor.item.id }
      }
    })
    const original = f.kernel.getN8nReviewNativeAdmission(executor.original.idempotencyKey)
    expect(original).toMatchObject({
      queueItemId: executor.original.id,
      inputReceipt: { taskId: executor.original.id, dispatchId: executor.original.id },
      outputRefs: { queueItemId: executor.item.id, nativeTurnId: executor.item.turnId }
    })
    expect(executor.original).toMatchObject({ status: 'failed', turnId: 'original-turn-executor' })
    const reviewerText = reviewerTask.prompt.split('{{draft}}').join(JSON.stringify(draft))
    await completeReviewFixture(
      f,
      workflowRunId,
      'reviewer',
      reviewerText,
      { decision: 'accept', receivedDraft: draft },
      items
    )
    expect(
      f.authority.getNodeExecutionIdentity(workflowRunId, 'reviewer')?.completion?.inputReceipt
        ?.inputs
    ).toMatchObject([{ sourceNodeId: 'executor', sourceTaskId: executor.item.id }])
    f.state.status = 'success'
    await f.authority.refresh(workflowRunId)
    expect(f.authority.get(workflowRunId)?.status).toBe('completed')
  })

  it('binds reviewer input to the completed original draft and promotes only after both receipts and engine terminal', async () => {
    const f = fixture()
    const { workflowRunId } = await f.dispatcher.dispatch(f.call)
    const launch = f.kernel.getN8nReviewLaunch(workflowRunId)!
    const items: NativeChatQueueItem[] = []
    const draft = { title: 'Actual {{draft}} bytes', nested: { quote: '"value"' } }
    const executorTask = launch.definition.nodes.find((node) => node.id === 'executor')!.task!
    const reviewerTask = launch.definition.nodes.find((node) => node.id === 'reviewer')!.task!
    const executorText = executorTask.prompt
      .split('{{roundInput}}')
      .join(JSON.stringify(launch.roundInput))
    await completeReviewFixture(f, workflowRunId, 'executor', executorText, draft, items)
    const reviewerText = reviewerTask.prompt.split('{{draft}}').join(JSON.stringify(draft))
    const reviewer = await completeReviewFixture(
      f,
      workflowRunId,
      'reviewer',
      reviewerText,
      { decision: 'accept', receivedDraft: draft },
      items
    )
    const identity = f.authority.getNodeExecutionIdentity(workflowRunId, 'reviewer')
    expect(identity?.completion?.inputReceipt?.inputs).toMatchObject([
      { sourceNodeId: 'executor', sourceTaskId: 'original-queue-executor' }
    ])
    expect(f.authority.get(workflowRunId)?.status).toBe('running')
    f.state.status = 'success'
    await f.authority.refresh(workflowRunId)
    expect(f.authority.get(workflowRunId)?.status).toBe('completed')
    expect(f.dispatcher.readInputEvidence('intent').receipt.inputs).toMatchObject([
      { sourceNodeId: 'executor', sourceTaskId: 'original-queue-executor' }
    ])
    const promoted = f.dispatcher.promote('intent')
    expect(promoted.contract.workflowBinding).toMatchObject({
      executionAuthority: 'n8n',
      n8nExecution: launch.execution
    })
    reviewer.item.turnId = 'different-original-turn'
    expect(f.authority.getNodeExecutionIdentity(workflowRunId, 'reviewer')?.completion).toBeNull()
    expect(f.authority.get(workflowRunId)?.status).toBe('running')
  })
})
