import { describe, expect, it } from 'vitest'
import { withConversationSessions } from './room-v2-room-overview'

describe('withConversationSessions', () => {
  it('lists the native sessions of active members that have one', () => {
    const repository = {
      listMembers: () => [
        { agentId: 'a', status: 'active' as const },
        { agentId: 'b', status: 'left' as const },
        { agentId: 'c', status: 'active' as const }
      ],
      getConversationBinding: (_roomId: string, agentId: string) =>
        agentId === 'c' ? null : { sessionRef: `session-${agentId}` }
    }
    const result = withConversationSessions(repository, { room: { id: 'room-1' } })
    expect(result.conversationSessionIds).toEqual(['session-a'])
  })
})
