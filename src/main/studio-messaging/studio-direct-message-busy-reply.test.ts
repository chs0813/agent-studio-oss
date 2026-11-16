import { expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { agentActionProvider } from '../room-v2/room-v2-agent-actions.fixture'
import { StudioDirectMessageHost } from './studio-direct-message-host'

it.each(['/another-worktree', undefined])(
  'notifies passively while the same Agent works in another session (reply cwd=%s)',
  async (cwd) => {
    const provider = agentActionProvider('codex', 'a')
    provider.state.completeAutomatically = false
    const adapter: NativeSessionAdapter = {
      ...provider.adapter,
      sendWithReceipt: async (binding, text, options) => {
        const receipt = await provider.adapter.send(binding, text, options)
        if (!receipt) {
          throw new Error('fixture_send_receipt_missing')
        }
        return receipt
      },
      verifyDurableTurn: async () => ({ reply: 'done' })
    }
    const adapters = new Map([['codex', adapter]])
    const queue = new NativeChatMessageQueue({
      databasePath: ':memory:',
      adapters,
      validateAttachments: async () => []
    })
    const agent: ManagedAgentInstance = {
      id: 'a',
      system: 'codex',
      displayName: 'A',
      workspaceId: 'global-floating-terminal',
      workspacePath: '/agent',
      tabId: null,
      lastOpenedAt: null,
      createdAt: new Date().toISOString()
    }
    const host = new StudioDirectMessageHost({
      store: { getManagedAgentInstances: () => [agent] },
      queue,
      adapters
    })
    const active: NativeSessionBinding = {
      agent: 'codex',
      managedAgentId: 'a',
      sessionId: 'room-session',
      cwd: '/agent'
    }
    const reply: NativeSessionBinding = {
      agent: 'codex',
      managedAgentId: 'a',
      sessionId: 'private-session',
      ...(cwd ? { cwd } : {})
    }
    const origin = {
      kind: 'agent_direct',
      fromAgentId: 'b',
      fromName: 'B',
      dmId: 'dm-busy',
      direction: 'reply'
    } as const
    try {
      // The original Room turn is outside the private queue, but shares the Agent identity.
      await adapter.send(active, 'original Room work')
      const first = await host.send(reply, 'one exact reply', 'studio-dm:dm-busy:reply', origin)
      await host.send(reply, 'one exact reply', 'studio-dm:dm-busy:reply', origin)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(provider.adapter.send).toHaveBeenCalledOnce()
      expect(queue.findManagedRequest('a', 'studio-dm:dm-busy:reply')).toMatchObject({
        id: first.id,
        status: 'completed'
      })
      expect(adapter.createSession).not.toHaveBeenCalled()

      provider.state.completeAutomatically = true
      provider.complete()
      expect(provider.adapter.send).toHaveBeenCalledOnce()
      queue.enqueueManagedRequest({
        hostKey: 'local',
        binding: reply,
        text: '继续原任务',
        idempotencyKey: 'next-request'
      })
      await vi.waitFor(() => expect(provider.adapter.send).toHaveBeenCalledTimes(2))
      expect(provider.adapter.send.mock.calls[1]?.[0]).toEqual(reply)
      expect(provider.adapter.send.mock.calls[1]?.[1]).toContain('one exact reply')
      await host.send(reply, 'one exact reply', 'studio-dm:dm-busy:reply', origin)
      expect(provider.adapter.send).toHaveBeenCalledTimes(2)
      expect(adapter.createSession).not.toHaveBeenCalled()
    } finally {
      host.close()
      await queue.close()
    }
  }
)
