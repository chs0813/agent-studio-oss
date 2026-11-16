import { describe, expect, it } from 'vitest'
import { hermesRoomProtocolFixture } from './hermes-room-protocol.fixture'

describe('Hermes guard at the native WebSocket boundary', () => {
  it.each(['model', 'observer'] as const)(
    'does not submit ordinary chat after %s revokes the guard',
    async (stage) => {
      const f = hermesRoomProtocolFixture()
      const adapter = f.createAdapter()
      const binding = {
        agent: 'hermes',
        sessionId: 'hermes-room-b',
        agentInstanceId: f.profile,
        model: 'selected-model'
      } as const
      let current = true
      const remove = adapter.onEvent((event) => {
        if (stage === 'observer' && event.message?.role === 'user') {
          current = false
        }
      })
      f.intercept((frame) => {
        if (stage === 'model' && frame.method === 'slash.exec') {
          current = false
        }
        return false
      })
      try {
        await expect(
          adapter.send(binding, 'question', {
            beforeSend: () => {
              if (!current) {
                throw new Error('room_grant_revoked')
              }
            }
          })
        ).rejects.toThrow('grant_revoked')
        expect(f.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(0)
        expect(f.peer.sent.filter((frame) => frame.method === 'slash.exec')).toHaveLength(1)
      } finally {
        remove()
        await adapter.close()
      }
    }
  )

  it.each(['rotated', 'busy'] as const)(
    'does not submit a verified prompt when model preparation leaves the runtime %s',
    async (change) => {
      const f = hermesRoomProtocolFixture()
      const adapter = f.createAdapter()
      f.intercept((frame) => {
        if (frame.method === 'slash.exec') {
          if (change === 'rotated') {
            f.peer.storedId = 'different-session'
          }
          if (change === 'busy') {
            f.peer.status = 'working'
          }
        }
        return false
      })
      try {
        await expect(
          adapter.sendWithReceipt(
            {
              agent: 'hermes',
              sessionId: 'hermes-room-b',
              agentInstanceId: f.profile,
              model: 'selected-model'
            },
            'question',
            { beforeSend: () => {} }
          )
        ).rejects.toThrow(change === 'rotated' ? 'identity_changed' : 'busy')
        expect(f.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(0)
      } finally {
        await adapter.close()
      }
    }
  )
})
