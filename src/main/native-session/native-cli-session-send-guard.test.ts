import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type * as NativeCliSessionLaunch from './native-cli-session-launch'
import type { PreparedClaudeTurn } from './native-cli-session-launch'

let finishPreparation: ((prepared: PreparedClaudeTurn) => void) | undefined

vi.mock('./native-cli-session-launch', async (importOriginal) => {
  const original = await importOriginal<typeof NativeCliSessionLaunch>()
  return {
    ...original,
    prepareClaudeNativeTurn: () =>
      new Promise<PreparedClaudeTurn>((resolve) => {
        finishPreparation = resolve
      })
  }
})

import { NativeCliSessionAdapter } from './native-cli-session'

describe('NativeCliSessionAdapter send guard after preparation', () => {
  it('does not spawn a Claude turn when Room authorization is revoked during turn preparation', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This fake exposes only the EventEmitter methods reached before the guarded spawn is rejected.
    const spawnProcess = vi.fn(() => new EventEmitter() as never)
    const adapter = new NativeCliSessionAdapter('claude', { spawnProcess })
    const binding = { agent: 'claude' as const, sessionId: 'claude-room-guard' }
    let revoked = false
    const beforeSend = vi.fn(() => {
      if (revoked) {
        throw new Error('room_grant_revoked')
      }
    })
    const sending = adapter.sendWithReceipt(binding, 'do not deliver', { beforeSend })
    await vi.waitFor(() => expect(finishPreparation).toBeTypeOf('function'))

    revoked = true
    finishPreparation?.({ args: [], env: {} })
    await expect(sending).rejects.toThrow('room_grant_revoked')
    expect(beforeSend).toHaveBeenCalledOnce()
    expect(spawnProcess).not.toHaveBeenCalled()
    await adapter.close()
  })
})
