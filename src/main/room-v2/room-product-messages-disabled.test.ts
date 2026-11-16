import { describe, expect, it, vi } from 'vitest'
import { operatorMessageEvent } from './room-product-messages'
import { agent } from '../native-session/native-session-adapter.fixture'

describe('Room direct target admission', () => {
  it('rejects disabled targets before creating an event but permits untargeted messages', () => {
    const context = {
      agents: [{ ...agent, disabled: true }],
      members: [],
      intentHash: 'hash',
      createdAt: '2026-10-14',
      createId: vi.fn((prefix: string) => prefix)
    }
    const request = { roomId: 'room', idempotencyKey: 'key', body: 'Reply OK' }
    expect(() => operatorMessageEvent({ ...request, targetAgentId: agent.id }, context)).toThrow(
      'managed_agent_disabled'
    )
    expect(() => operatorMessageEvent({ ...request, targetAgentIds: [agent.id] }, context)).toThrow(
      'managed_agent_disabled'
    )
    expect(context.createId).not.toHaveBeenCalled()
    expect(operatorMessageEvent(request, context)).toMatchObject({
      type: 'message',
      body: request.body
    })
  })
})
