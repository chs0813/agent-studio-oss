import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import { NativeSessionAttachmentsSchema } from '../../shared/native-session-attachments'
import { NativeChatMessageQueue } from './native-chat-message-queue'

const binding: NativeSessionBinding = {
  agent: 'claude',
  sessionId: 'provider-session',
  managedAgentId: 'managed-agent',
  cwd: '/workspace'
}
const scope: NativeChatQueueScope = { hostKey: 'local', binding }

const owners: NativeChatMessageQueue[] = []
afterEach(() => {
  while (owners.length > 0) {
    owners.pop()?.close()
  }
})

function queueWith(send: NativeSessionAdapter['send']): NativeChatMessageQueue {
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    supportsSendGuard: true,
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: 'runtime', messages: [] }),
    send,
    abort: vi.fn().mockResolvedValue(undefined),
    onEvent: () => () => {},
    close: vi.fn().mockResolvedValue(undefined)
  }
  const owner = new NativeChatMessageQueue({
    databasePath: ':memory:',
    validateAttachments: async (input) => NativeSessionAttachmentsSchema.parse(input ?? []),
    workingFolderExists: async () => true,
    adapters: new Map([['claude', adapter]])
  })
  owners.push(owner)
  return owner
}

describe('native chat queue while the session is compacted before sending', () => {
  it('marks the sending message as compacting and clears it once the prompt is submitted', async () => {
    let finishCompaction = (): void => {}
    const compacted = new Promise<void>((resolve) => {
      finishCompaction = resolve
    })
    const owner = queueWith(async (_b, _t, options?: NativeSessionSendOptions) => {
      options?.onPreparing?.('compacting')
      await compacted
      options?.beforeSend()
      return { turnId: 'turn-1' }
    })
    owner.enqueue({ ...scope, idempotencyKey: 'k1', text: 'hello' })
    await vi.waitFor(() =>
      expect(owner.list(scope).items[0]).toMatchObject({
        status: 'dispatching',
        preparation: 'compacting'
      })
    )
    finishCompaction()
    await vi.waitFor(() => expect(owner.list(scope).items[0]?.turnId).toBe('turn-1'))
    expect(owner.list(scope).items[0]?.status).toBe('submitted')
    expect(owner.list(scope).items[0]?.preparation).toBeUndefined()
  })
})
