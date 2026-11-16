import { expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { NativeSessionTurnInterruptedError } from '../native-session/native-session-turn-interruption'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'
import { StudioQuotaRecoveryMonitor } from '../studio-ops/studio-quota-recovery-monitor'
import { RoomV2QuotaRecovery } from './room-v2-quota-recovery'
import { fixture, NOW } from './room-v2-native-delivery.fixture'

it.each(['manual', 'off'] as const)(
  'automatically restores both private and room messages with rotation %s',
  async (rotationMode) => {
    const original = nativeQuotaIdentity('hermes', 'original-account')!
    let identity = original
    let time = new Date(NOW)
    let queue: NativeChatMessageQueue | undefined
    const f = fixture(
      () => time,
      (key) => queue?.getQuotaHold(key) ?? null
    )
    f.adapter.getQuotaIdentity = vi.fn(async () => identity)
    const binding = { ...f.binding, sessionId: 'private-session' }
    const scope = { hostKey: 'local' as const, binding }
    const listeners = new Set<(event: NativeSessionEvent) => void>()
    let refused = false
    const privateAdapter = {
      ...f.adapter,
      onEvent: (fn: (event: NativeSessionEvent) => void) => {
        listeners.add(fn)
        return () => {
          listeners.delete(fn)
        }
      },
      sendWithReceipt: vi.fn(async () => {
        if (!refused) {
          refused = true
          for (const fn of listeners) {
            fn({
              binding,
              lifecycle: {
                state: 'interrupted',
                turnId: 'private-refused',
                timestamp: time.getTime()
              },
              error: 'rate_limit',
              quotaExhausted: true,
              quotaExecutionNotStarted: true,
              quotaIdentity: original,
              quotaResetAt: new Date(time.getTime() + 60_000).toISOString()
            })
          }
          throw new NativeSessionTurnInterruptedError('rate_limit', 'private-refused')
        }
        for (const fn of listeners) {
          fn({ ...f.frame('completed', 'private done', 'private-resumed'), binding })
        }
        return { turnId: 'private-resumed' }
      })
    }
    queue = new NativeChatMessageQueue({
      databasePath: ':memory:',
      adapters: new Map([['hermes', privateAdapter]]),
      validateAttachments: async () => [],
      probeQuotaRecovery: async () => true,
      now: () => time
    })
    try {
      queue.enqueue({ ...scope, text: 'private original task', idempotencyKey: 'private-original' })
      await vi.waitFor(() => expect(queue?.getQuotaHold(original)).not.toBeNull())
      await f.service.deliver(f.event)
      expect(f.adapter.send).not.toHaveBeenCalled()
      const recovery = new RoomV2QuotaRecovery(f.repository, f.conversations, f.service, {})
      const owner = queue
      const monitor = new StudioQuotaRecoveryMonitor({
        settings: () => ({
          subscriptionRotation: { rotationMode }
        }),
        listCandidates: () => [
          ...owner.listQuotaRecoveryCandidates(),
          ...recovery.automaticCandidates()
        ],
        preview: (binding) => owner.previewQuotaRecovery({ hostKey: 'local', binding }),
        recover: (binding, ids, held, canRecover) =>
          owner.recoverQuota({ hostKey: 'local', binding }, ids, held, canRecover),
        held: (key) => !!owner.getQuotaHold(key),
        onRecovered: vi.fn(),
        now: () => time
      })
      await monitor.tick()
      expect(f.adapter.send).not.toHaveBeenCalled()
      if (rotationMode === 'manual') {
        identity = nativeQuotaIdentity('hermes', 'manually-selected-account')!
      } else {
        time = new Date(time.getTime() + 65_000)
      }
      await monitor.tick()
      await vi.waitFor(() => expect(owner.list(scope).items.at(-1)?.status).toBe('completed'))
      expect(f.adapter.send).toHaveBeenCalledOnce()
      expect(f.repository.listLatestMemberDeliveries('room-a')[0]?.status).toBe('completed')
      expect(privateAdapter.sendWithReceipt).toHaveBeenCalledTimes(2)
      await monitor.close()
    } finally {
      await queue.close()
    }
  }
)
