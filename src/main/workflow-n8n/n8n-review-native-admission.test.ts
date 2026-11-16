import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { workflowPromptHash } from '../workflow/workflow-prompt-evidence'
import { N8nNativeAgentTasks, n8nAgentTaskRequestKey } from './n8n-native-agent-task'
import { N8nReviewNativeAdmission } from './n8n-review-native-admission'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()?.()
  }
})
const binding: NativeSessionBinding = {
  agent: 'grok',
  managedAgentId: 'reviewer',
  sessionId: 'frozen-session',
  cwd: '/workspace',
  model: 'configured-model',
  effort: 'high'
}
const identity = {
  executionId: 'original-execution',
  engineConnectionId: 'engine',
  nodeId: 'review',
  requestId: 'first',
  managedAgentId: 'reviewer'
}
const request = {
  ...identity,
  text: '  Review actual draft\n',
  reviewOrigin: { intentId: 'intent', workflowRunId: 'review-run' }
}
const admission = {
  workflowRunId: 'review-run',
  binding,
  authority: { executionHostId: 'local', approvedRoot: '/workspace' },
  resolvedPrompt: {
    prompt: request.text,
    promptSha256: workflowPromptHash(request.text),
    inputs: []
  },
  output: { mode: 'structured' as const, schema: { type: 'object' } }
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'studio-n8n-review-admission-'))
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'kernel.db')
  let repository = new CollaborationKernelRepository(path)
  cleanups.push(() => repository.close())
  const verify = vi.fn(async () => admission)
  const createOwner = () =>
    new N8nReviewNativeAdmission({
      bridgeConnectionId: 'bridge',
      repository,
      verify
    })
  let reviewAdmission = createOwner()
  let item: NativeChatQueueItem | null = null
  const resolveBinding = vi.fn(async () => ({ ...binding, sessionId: 'changed-session' }))
  const send = vi.fn(async (target: NativeSessionBinding, text: string, key: string) => {
    item = {
      hostKey: 'local',
      binding: target,
      text,
      idempotencyKey: key,
      id: 'queue-item',
      status: 'submitted',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
    return { ok: true as const, queueItemId: item.id }
  })
  const createTasks = () =>
    new N8nNativeAgentTasks({
      connectionId: 'bridge',
      reviewAdmission,
      resolveBinding,
      send,
      findAccepted: async (agent, key) =>
        item?.binding.managedAgentId === agent && item.idempotencyKey === key ? item : null,
      findAttempt: async () => item,
      getQueue: async (target) => ({ hostKey: 'local', binding: target, items: item ? [item] : [] })
    })
  return {
    verify,
    resolveBinding,
    send,
    createTasks,
    owner: () => reviewAdmission,
    item: () => item,
    restart() {
      repository.close()
      repository = new CollaborationKernelRepository(path)
      reviewAdmission = createOwner()
    }
  }
}

describe('main-owned review admission on the existing native queue', () => {
  it('freezes the verified session and exact prompt and records the original queue receipt', async () => {
    const f = fixture()
    const item = await f.createTasks().submit(request)
    expect(f.resolveBinding).not.toHaveBeenCalled()
    expect(f.send).toHaveBeenCalledWith(
      binding,
      request.text,
      n8nAgentTaskRequestKey(identity, 'bridge'),
      { frozenBinding: true }
    )
    const scope = f.owner().outputScope(identity, item)
    expect(scope).toMatchObject({ workflowRunId: 'review-run', authority: admission.authority })
    expect(scope?.inputReceipt).toMatchObject({
      taskId: item.id,
      dispatchId: item.id,
      targetAgentId: 'reviewer',
      provider: 'grok',
      sessionId: 'frozen-session',
      promptSha256: workflowPromptHash(request.text)
    })
  })

  it('replays from durable admission after restart without changing the session or resending', async () => {
    const f = fixture()
    const first = await f.createTasks().submit(request)
    const original = f.owner().outputScope(identity, first)
    f.restart()
    f.verify.mockRejectedValue(new Error('engine offline'))
    expect(await f.createTasks().submit(request)).toEqual(first)
    expect(f.owner().outputScope(identity, first)).toEqual(original)
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.verify).toHaveBeenCalledTimes(1)
    await expect(
      f
        .createTasks()
        .submit({ ...request, reviewOrigin: { ...request.reviewOrigin, intentId: 'other' } })
    ).rejects.toThrow('n8n_review_admission_conflict')
    await expect(f.createTasks().submit({ ...request, text: 'tampered' })).rejects.toThrow(
      'n8n_agent_task_request_conflict'
    )
  })

  it('refuses unverified origins and conflicting automation origin before resolving or sending', async () => {
    const f = fixture()
    f.verify.mockRejectedValue(new Error('n8n_review_execution_mismatch'))
    await expect(f.createTasks().submit(request)).rejects.toThrow('n8n_review_execution_mismatch')
    await expect(
      f.createTasks().submit({
        ...request,
        automationOrigin: { intentId: 'auto', workflowId: 'flow', versionId: 'v1' }
      })
    ).rejects.toThrow()
    expect(f.resolveBinding).not.toHaveBeenCalled()
    expect(f.send).not.toHaveBeenCalled()
  })

  it('returns a bounded refusal without exposing unclassified verifier details', async () => {
    const f = fixture()
    const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {})
    cleanups.push(() => diagnostic.mockRestore())
    f.verify.mockRejectedValue(new Error('private runtime details'))
    await expect(f.createTasks().submit(request)).rejects.toMatchObject({
      message: 'n8n_review_execution_unverifiable',
      admission: { state: 'rejected', connectionId: 'bridge', identity }
    })
    expect(diagnostic).toHaveBeenCalledWith(
      '[n8n.review.admission]',
      JSON.stringify({ errorType: 'Error' })
    )
    expect(f.send).not.toHaveBeenCalled()
  })

  it('records schema issue paths without including original values or validation messages', async () => {
    const f = fixture()
    const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {})
    cleanups.push(() => diagnostic.mockRestore())
    const parsed = z.object({ workflowData: z.object({ nodes: z.array(z.string()) }) }).safeParse({
      workflowData: { nodes: [{ privateValue: 'secret-input' }] }
    })
    if (parsed.success) {
      throw new Error('Expected invalid diagnostic fixture')
    }
    f.verify.mockRejectedValue(parsed.error)
    await expect(f.createTasks().submit(request)).rejects.toThrow(
      'n8n_review_execution_unverifiable'
    )
    expect(diagnostic).toHaveBeenCalledWith(
      '[n8n.review.admission]',
      JSON.stringify({
        errorType: 'ZodError',
        validation: [{ code: 'invalid_type', path: ['workflowData', 'nodes', 0] }]
      })
    )
    expect(f.send).not.toHaveBeenCalled()
  })

  it('repairs a missing accepted receipt from the original queue after restart without another send', async () => {
    const f = fixture()
    const owner = f.owner()
    const record = vi
      .spyOn(owner, 'recordAccepted')
      .mockRejectedValueOnce(new Error('write failed'))
    await expect(f.createTasks().submit(request)).rejects.toThrow('write failed')
    expect(f.item()).not.toBeNull()
    record.mockRestore()
    f.restart()
    const item = await f.createTasks().submit(request)
    expect(f.owner().outputScope(identity, item)?.inputReceipt?.taskId).toBe(item.id)
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.verify).toHaveBeenCalledTimes(1)
  })

  it('refuses queue binding, text, and output scope tampering while ordinary requests remain ordinary', async () => {
    const f = fixture()
    const item = await f.createTasks().submit(request)
    for (const mutated of [
      { ...item, binding: { ...binding, sessionId: 'wrong-session' } },
      { ...item, binding: { ...binding, cwd: '/other' } },
      { ...item, text: 'changed' },
      { ...item, id: 'other-queue-item' }
    ]) {
      expect(() => f.owner().outputScope(identity, mutated)).toThrow(
        'n8n_review_native_receipt_mismatch'
      )
    }
    expect(f.owner().outputScope({ ...identity, nodeId: 'ordinary' }, item)).toBeNull()
    expect(f.owner().outputScope({ ...identity, engineConnectionId: 'other' }, item)).toBeNull()
  })

  it('requires a main admission owner and never resolves review tasks through mutable settings', async () => {
    const resolveBinding = vi.fn(async () => binding)
    const send = vi.fn(async () => ({ ok: true as const, queueItemId: 'q' }))
    const tasks = new N8nNativeAgentTasks({
      connectionId: 'bridge',
      resolveBinding,
      send,
      findAccepted: async () => null,
      findAttempt: async () => null,
      getQueue: async () => ({ hostKey: 'local', binding, items: [] })
    })
    await expect(tasks.submit(request)).rejects.toThrow('n8n_review_admission_unavailable')
    expect(resolveBinding).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('rechecks a prepared admission that has not reached the queue before allowing a send', async () => {
    const f = fixture()
    await f.owner().prepare(request)
    f.verify.mockRejectedValue(new Error('n8n_review_execution_no_longer_live'))
    await expect(f.createTasks().submit(request)).rejects.toThrow(
      'n8n_review_execution_no_longer_live'
    )
    expect(f.send).not.toHaveBeenCalled()
  })

  it('refuses a changed frozen snapshot or mismatched prompt hash before queue admission', async () => {
    const f = fixture()
    await f.owner().prepare(request)
    f.verify.mockResolvedValue({ ...admission, binding: { ...binding, sessionId: 'changed' } })
    await expect(f.createTasks().submit(request)).rejects.toThrow('n8n_review_admission_conflict')
    f.verify.mockResolvedValue({
      ...admission,
      resolvedPrompt: {
        ...admission.resolvedPrompt,
        promptSha256: workflowPromptHash('other')
      }
    })
    await expect(f.createTasks().submit(request)).rejects.toThrow('n8n_review_admission_mismatch')
    expect(f.send).not.toHaveBeenCalled()
  })

  it('does not bind the same review node to a different original execution', async () => {
    const f = fixture()
    await f.createTasks().submit(request)
    await expect(
      f.createTasks().submit({ ...request, executionId: 'another-execution' })
    ).rejects.toThrow('n8n_review_admission_conflict')
    expect(f.send).toHaveBeenCalledTimes(1)
  })
})
