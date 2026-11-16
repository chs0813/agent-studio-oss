import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { nativeChatQueueItemId } from '../native-chat/native-chat-message-queue-identity'
import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { workflowPromptHash } from '../workflow/workflow-prompt-evidence'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session-binding'
import { n8nAgentTaskRequestKey } from './n8n-native-agent-task'
import { N8nReviewNativeAdmission } from './n8n-review-native-admission'
import { call, cleanups, connectionId, fixture, identity, request } from './n8n-native-host.fixture'

const { prepare } = vi.hoisted(() => ({ prepare: vi.fn(async () => 'rebound-session') }))
vi.mock('../native-session/managed-codex-session-lifecycle', () => ({
  managedCodexSessionLifecycle: { prepare }
}))
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
  prepare.mockClear()
})

function reviewFixture() {
  const f = fixture(undefined, true)
  cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
  const binding = nativeSessionBindingForManagedAgent(f.store.getManagedAgentInstances()[0]!)
  if (!binding) {
    throw new Error('fixture binding missing')
  }
  const text = '  Review exact draft\n'
  const output = { mode: 'structured' as const, schema: { type: 'object' } }
  const review = {
    ...request,
    text,
    reviewOrigin: { intentId: 'intent', workflowRunId: 'review-run' }
  }
  const verified = {
    workflowRunId: 'review-run',
    binding,
    authority: { executionHostId: 'local', approvedRoot: f.directory },
    resolvedPrompt: { prompt: text, promptSha256: workflowPromptHash(text), inputs: [] },
    output
  }
  const verify = vi.fn(async () => verified)
  f.host.setReviewAdmissionVerifier(verify)
  return { ...f, review, verified, verify, output }
}

describe('review admission through the registered HTTP host', () => {
  it('preserves successor status and output when cancellation targets its failed ancestor', async () => {
    const f = reviewFixture()
    f.send
      .mockResolvedValueOnce({ turnId: 'failed-turn' })
      .mockResolvedValueOnce({ turnId: 'retry-turn' })
    await f.host.apply({ connectionId, enabled: true, port: 0 })
    const admitted = await call(f.host, '/tasks', f.review)
    const original = (await admitted.json()).item
    await vi.waitFor(() =>
      expect(
        f.queue.findManagedRequest(
          identity.managedAgentId,
          n8nAgentTaskRequestKey(identity, connectionId)
        )?.turnId
      ).toBe('failed-turn')
    )
    f.emit({
      binding: f.verified.binding,
      terminalFailure: true,
      lifecycle: { state: 'completed', turnId: 'failed-turn', timestamp: Date.now() }
    })
    await vi.waitFor(() =>
      expect(
        f.queue.findManagedRequest(
          identity.managedAgentId,
          n8nAgentTaskRequestKey(identity, connectionId)
        )?.status
      ).toBe('failed')
    )
    const saved = f.outputs?.repository.getN8nReviewNativeAdmission(
      n8nAgentTaskRequestKey(identity, connectionId)
    )
    const retried = await call(f.host, '/tasks/retry', {
      ...identity,
      itemId: original.id,
      retryMode: 'new_attempt'
    })
    expect(retried.status).toBe(200)
    const successor = (await retried.json()).item
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2))
    await vi.waitFor(() =>
      expect(f.queue.list(original).items.find((item) => item.id === successor.id)?.turnId).toBe(
        'retry-turn'
      )
    )
    const beforeCancel = f.queue.list(original)
    expect(() => f.queue.cancelQueued(original, original.id)).toThrow(
      'native_chat_queue_transition_conflict'
    )
    expect(f.queue.list(original)).toEqual(beforeCancel)
    expect(f.send).toHaveBeenCalledTimes(2)
    f.emit({
      binding: f.verified.binding,
      lifecycle: { state: 'completed', turnId: 'retry-turn', timestamp: Date.now() }
    })
    f.history.mockResolvedValue([
      {
        id: 'retry-final',
        role: 'assistant',
        turnId: 'retry-turn',
        source: 'transcript',
        timestamp: Date.now(),
        phase: 'final_answer',
        blocks: [{ type: 'text', text: '{"draft":"recovered"}' }]
      }
    ])
    const status = await call(f.host, '/tasks/status', identity)
    expect(status.status).toBe(200)
    expect(await status.json()).toMatchObject({
      item: { id: successor.id, status: 'completed', turnId: 'retry-turn' }
    })
    const parent = f.queue.findManagedRequest(
      identity.managedAgentId,
      n8nAgentTaskRequestKey(identity, connectionId)
    )!
    const actual = f.queue.list(parent).items.find((item) => item.id === successor.id)!
    expect(parent.status).toBe('failed')
    expect(actual.idempotencyKey).toBe(`retry:${parent.id}`)
    expect(actual.id).toBe(
      nativeChatQueueItemId(nativeChatQueueScopeKey(parent), actual.idempotencyKey)
    )
    expect(actual.binding).toEqual(parent.binding)
    expect(actual.text).toBe(parent.text)
    expect(actual.attachments ?? []).toEqual(parent.attachments ?? [])
    const reader = new N8nReviewNativeAdmission({
      bridgeConnectionId: connectionId,
      repository: f.outputs!.repository,
      findAttempt: (id, key, itemId) => f.queue.findManagedRequestAttempt(id, key, itemId),
      verify: async () => {
        throw new Error('must_not_admit')
      }
    })
    expect(reader.outputScope(identity, actual)?.inputReceipt).toMatchObject({
      taskId: actual.id,
      dispatchId: actual.id
    })
    for (const forged of [
      { ...actual, text: 'different prompt' },
      { ...actual, idempotencyKey: 'different key' },
      { ...actual, retryOfItemId: 'unrelated parent' },
      { ...actual, binding: { ...actual.binding, sessionId: 'other-session' } },
      { ...actual, turnId: 'self-reported-turn' },
      { ...actual, id: 'self-reported-attempt' }
    ]) {
      expect(() => reader.outputScope(identity, forged)).toThrow(
        'n8n_review_native_receipt_mismatch'
      )
    }

    const response = await call(f.host, '/tasks/output', { ...identity, output: f.output })
    expect(await response.json()).toMatchObject({
      output: { queueItemId: successor.id, nativeTurnId: 'retry-turn' }
    })
    expect(response.status).toBe(200)
    expect(
      f.outputs?.repository.getN8nReviewNativeAdmission(
        n8nAgentTaskRequestKey(identity, connectionId)
      )
    ).toMatchObject({
      queueItemId: original.id,
      inputReceipt: saved?.inputReceipt,
      outputRefs: { queueItemId: successor.id, nativeTurnId: 'retry-turn' }
    })
    expect(
      f.queue.findManagedRequest(
        identity.managedAgentId,
        n8nAgentTaskRequestKey(identity, connectionId)
      )
    ).toMatchObject({
      id: original.id,
      status: 'failed',
      turnId: 'failed-turn'
    })
    expect(f.send).toHaveBeenCalledTimes(2)
  })

  it('preserves prompt bytes and reads canonical review-scoped outputs after host restart', async () => {
    const f = reviewFixture()
    const settings = await f.host.apply({ connectionId, enabled: true, port: 0 })
    const response = await call(f.host, '/tasks', f.review)
    expect(response.status).toBe(200)
    const item = (await response.json()).item
    expect(item.text).toBe(f.review.text)
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
    await vi.waitFor(() =>
      expect(
        f.queue.findManagedRequest(
          identity.managedAgentId,
          n8nAgentTaskRequestKey(identity, connectionId)
        )?.turnId
      ).toBe('turn')
    )
    f.emitCompleted()
    f.history.mockResolvedValue([
      {
        id: 'original-final',
        role: 'assistant',
        turnId: 'turn',
        source: 'transcript',
        timestamp: Date.now(),
        phase: 'final_answer',
        blocks: [{ type: 'text', text: '{"draft":"actual"}' }]
      }
    ])
    const outputRequest = { ...identity, output: f.output }
    const outputResponse = await call(f.host, '/tasks/output', outputRequest)
    expect(outputResponse.status).toBe(200)
    const original = await outputResponse.json()
    const saved = f.outputs?.repository.getN8nReviewNativeAdmission(
      n8nAgentTaskRequestKey(identity, connectionId)
    )
    expect(saved?.outputRefs).toEqual(original.output)
    expect(original.output.valueRefs[0].scope).toEqual({ kind: 'workflow', id: 'review-run' })
    expect(f.outputs?.repository.getReference(original.output.resultRef.refId)).toEqual(
      original.output.resultRef
    )
    expect(f.outputs?.repository.getReference(original.output.valueRefs[0].refId)).toEqual(
      original.output.valueRefs[0]
    )
    expect(() =>
      f.outputs?.repository.putN8nReviewNativeAdmission({
        ...saved,
        outputRefs: { ...original.output, nativeTurnId: 'another-turn' }
      })
    ).toThrow('n8n_review_admission_conflict')
    const repository = f.outputs?.repository
    const nativeItem = f.queue.findManagedRequest(
      identity.managedAgentId,
      n8nAgentTaskRequestKey(identity, connectionId)
    )
    if (!repository || !nativeItem) {
      throw new Error('fixture native receipt missing')
    }
    const reader = new N8nReviewNativeAdmission({
      bridgeConnectionId: connectionId,
      repository,
      verify: async () => {
        throw new Error('read must not admit')
      }
    })
    for (const mutated of [
      { ...original.output, queueItemId: 'wrong' },
      { ...original.output, nativeTurnId: 'wrong' },
      { ...original.output, nodeId: 'wrong' },
      { ...original.output, resultRef: { ...original.output.resultRef, provider: 'wrong' } },
      { ...original.output, resultRef: { ...original.output.resultRef, refId: 'not-canonical' } },
      {
        ...original.output,
        valueRefs: [{ ...original.output.valueRefs[0], scope: { kind: 'workflow', id: 'wrong' } }]
      }
    ]) {
      expect(() => reader.recordOutput(identity, nativeItem, mutated)).toThrow(
        'n8n_review_output_receipt_mismatch'
      )
    }
    expect(() =>
      reader.recordOutput(identity, { ...nativeItem, status: 'unknown' }, original.output)
    ).toThrow('n8n_review_output_receipt_mismatch')
    expect(
      (
        await call(f.host, '/tasks/output', {
          ...identity,
          output: { mode: 'structured', schema: { type: 'string' } }
        })
      ).status
    ).toBe(503)
    await f.host.stop()
    f.updateAgent({
      providerSession: { key: 'conversation_id', id: 'changed-session' },
      workspacePath: '/changed'
    })
    f.verify.mockRejectedValue(new Error('n8n engine offline'))
    await f.host.apply(settings)
    expect((await call(f.host, '/tasks', f.review)).status).toBe(200)
    expect(await (await call(f.host, '/tasks/output', outputRequest)).json()).toEqual(original)
    expect(f.verify).toHaveBeenCalledTimes(1)
    expect(f.send).toHaveBeenCalledTimes(1)
  })

  it('does not replace a frozen Codex session after native admission rejects it', async () => {
    const f = reviewFixture()
    f.updateAgent({ system: 'codex', providerSessionLifecycle: 'pending_first_turn' })
    f.verified.binding.agent = 'codex'
    await f.host.apply({ connectionId, enabled: true, port: 0 })
    const response = await call(f.host, '/tasks', f.review)
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: 'managed_codex_session_rebound_retry' })
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(f.send).not.toHaveBeenCalled()
    expect(
      f.queue.findManagedRequest(
        identity.managedAgentId,
        n8nAgentTaskRequestKey(identity, connectionId)
      )
    ).toBeNull()
  })

  it('rejects review submission when no verified production launch owner is available', async () => {
    const f = fixture(undefined, true)
    cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
    await f.host.apply({ connectionId, enabled: true, port: 0 })
    const response = await call(f.host, '/tasks', {
      ...request,
      reviewOrigin: { intentId: 'untrusted', workflowRunId: 'caller-selected' }
    })
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: 'n8n_review_admission_unavailable' })
    expect(f.send).not.toHaveBeenCalled()
  })

  it('queues a verified isolated Codex child without rebinding its pending default session', async () => {
    const f = reviewFixture()
    f.updateAgent({ system: 'codex', providerSessionLifecycle: 'pending_first_turn' })
    const binding = { ...f.verified.binding, agent: 'codex', sessionId: 'creation-owned-child' }
    f.host.setReviewAdmissionVerifier(async () => ({
      ...f.verified,
      binding,
      isolatedSession: true
    }))
    await f.host.apply({ connectionId, enabled: true, port: 0 })
    const forged = await call(f.host, '/tasks', { ...f.review, isolatedSession: true })
    expect(forged.status).toBe(400)
    const response = await call(f.host, '/tasks', f.review)
    expect(response.status).toBe(200)
    expect(prepare).not.toHaveBeenCalled()
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(
      f.queue.findManagedRequest(
        identity.managedAgentId,
        n8nAgentTaskRequestKey(identity, connectionId)
      )?.binding
    ).toEqual(binding)
  })
})
