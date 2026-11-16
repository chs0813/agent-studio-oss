import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { N8nReviewNativeAdmission } from './n8n-review-native-admission'
import { workflowPromptHash } from '../workflow/workflow-prompt-evidence'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { NativeChatMessageQueueStore } from '../native-chat/native-chat-message-queue-store'
import { nativeChatQueueItemId } from '../native-chat/native-chat-message-queue-identity'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueItem
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { N8nNativeAgentTasks, n8nAgentTaskRequestKey } from './n8n-native-agent-task'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()?.()
  }
})
const identity = {
  executionId: 'execution',
  nodeId: 'review',
  requestId: 'first',
  managedAgentId: 'agent'
}
function fixture(mutate: (item: NativeChatQueueItem) => NativeChatQueueItem = (item) => item) {
  const directory = mkdtempSync(join(tmpdir(), 'n8n-attempt-recovery-'))
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  const key = n8nAgentTaskRequestKey(identity, 'bridge')
  const binding = {
    agent: 'codex' as const,
    managedAgentId: 'agent',
    sessionId: 'session',
    cwd: directory
  }
  const original: NativeChatQueueItem = {
    id: nativeChatQueueItemId(nativeChatQueueScopeKey({ hostKey: 'local', binding }), key),
    idempotencyKey: key,
    hostKey: 'local',
    binding,
    text: 'frozen prompt',
    status: 'failed',
    failureKind: 'execution',
    turnId: 'original-turn',
    createdAt: '2026-10-15T00:00:00Z',
    updatedAt: '2026-10-15T00:00:00Z'
  }
  const retryKey = `retry:${original.id}`
  const successor = mutate({
    ...original,
    id: nativeChatQueueItemId(nativeChatQueueScopeKey(original), retryKey),
    idempotencyKey: retryKey,
    retryOfItemId: original.id,
    status: 'working',
    failureKind: undefined,
    turnId: 'successor-turn'
  })
  const path = join(directory, 'queue.sqlite')
  const store = new NativeChatMessageQueueStore(path)
  store.insert(nativeChatQueueScopeKey(original), original)
  store.insert(nativeChatQueueScopeKey(successor), successor)
  store.close()
  const verify = vi.fn<NonNullable<NativeSessionAdapter['verifyDurableTurn']>>()
  const send = vi.fn()
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    verifyDurableTurn: verify,
    send,
    resume: vi.fn(),
    abort: vi.fn(),
    close: vi.fn(),
    onEvent: () => () => {}
  }
  const queue = new NativeChatMessageQueue({
    databasePath: path,
    adapters: new Map([['codex', adapter]])
  })
  cleanups.push(() => queue.close())
  const tasks = new N8nNativeAgentTasks({
    connectionId: 'bridge',
    findAccepted: async (id, requestKey) => queue.reconcileManagedRequest(id, requestKey),
    findAttempt: async (id, requestKey, itemId) =>
      queue.reconcileManagedRequest(id, requestKey, { itemId }),
    resolveBinding: async () => binding,
    getQueue: async () => queue.list(original),
    send: async () => {
      throw new Error('must_not_send')
    }
  })
  return { queue, tasks, original, successor, verify, send }
}

describe('n8n selected successor durable recovery', () => {
  it('consumes the recovered successor through the same persisted review proof', async () => {
    const f = fixture()
    const repository = new CollaborationKernelRepository(':memory:')
    cleanups.push(() => repository.close())
    const request = {
      ...identity,
      text: f.original.text,
      reviewOrigin: { intentId: 'intent', workflowRunId: 'review-run' }
    }
    const owner = new N8nReviewNativeAdmission({
      bridgeConnectionId: 'bridge',
      repository,
      findAttempt: (id, key, itemId) => f.queue.findManagedRequestAttempt(id, key, itemId),
      verify: async () => ({
        workflowRunId: 'review-run',
        binding: f.original.binding,
        authority: { executionHostId: 'local', approvedRoot: f.original.binding.cwd },
        resolvedPrompt: {
          prompt: f.original.text,
          promptSha256: workflowPromptHash(f.original.text),
          inputs: []
        },
        output: { mode: 'structured', schema: { type: 'object' } }
      })
    })
    await owner.prepare(request)
    await owner.recordAccepted(request, f.original)
    f.verify.mockResolvedValue({ reply: '{"answer":"durable"}' })
    const actual = await f.tasks.status(identity)
    if (!actual) {
      throw new Error('missing recovered attempt')
    }
    expect(owner.outputScope(identity, actual)?.inputReceipt).toMatchObject({
      taskId: f.successor.id,
      dispatchId: f.successor.id
    })
    expect(
      repository.getN8nReviewNativeAdmission(f.original.idempotencyKey)?.inputReceipt?.taskId
    ).toBe(f.original.id)
    expect(f.send).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'success', receipt: { reply: 'durable answer' }, status: 'completed' },
    {
      name: 'failure',
      receipt: { reply: '', terminalFailure: true as const, errorCode: 'native_failed' },
      status: 'failed'
    },
    { name: 'no evidence', receipt: null, status: 'unknown' }
  ])(
    'rechecks the actual restarted attempt for $name without sending',
    async ({ receipt, status }) => {
      const f = fixture()
      f.verify.mockResolvedValue(receipt)
      expect(await f.tasks.status(identity)).toMatchObject({
        id: f.successor.id,
        turnId: 'successor-turn',
        status
      })
      expect(f.verify).toHaveBeenCalledExactlyOnceWith(
        f.successor.binding,
        'successor-turn',
        f.successor.text
      )
      expect(
        f.queue.findManagedRequest(identity.managedAgentId, f.original.idempotencyKey)
      ).toEqual(f.original)
      expect(f.queue.list(f.original).items).toHaveLength(2)
      expect(f.send).not.toHaveBeenCalled()
    }
  )

  it.each(['key', 'id', 'prompt'])(
    'rejects a forged successor %s before recovery',
    async (kind) => {
      const f = fixture((item) => ({
        ...item,
        ...(kind === 'key' ? { idempotencyKey: 'unrelated' } : {}),
        ...(kind === 'id' ? { id: 'self-reported-successor' } : {}),
        ...(kind === 'prompt' ? { text: 'different prompt' } : {})
      }))
      await expect(f.tasks.status(identity)).rejects.toThrow()
      expect(f.verify).not.toHaveBeenCalled()
      expect(f.send).not.toHaveBeenCalled()
    }
  )
})
