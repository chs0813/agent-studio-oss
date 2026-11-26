import { describe, expect, it } from 'vitest'
import { aggregateStudioAgentActivity } from './studio-agent-activity'
import { BACKGROUND_WORK_REASON, readBackgroundWorkActivity } from './studio-background-activity'

const agents = [{ id: 'agy', system: 'antigravity' as const }]
const binding = {
  agent: 'antigravity',
  sessionId: 'agy-session',
  cwd: '/tmp',
  managedAgentId: 'agy'
} as const

describe('background work activity', () => {
  it('shows an Agent as working in its room while work outlives the turn', () => {
    const since = Date.parse('2026-11-21T12:30:00Z')
    const rooms = {
      findConversationRoom: (provider: string, agentId: string, sessionId: string) =>
        provider === 'antigravity' && agentId === 'agy' && sessionId === 'agy-session'
          ? ({ roomId: 'room-1', title: '任务执行' } as never)
          : null
    }
    const [background] = readBackgroundWorkActivity({ work: [{ binding, since }], agents, rooms })
    expect(background).toEqual({
      agentId: 'agy',
      state: 'working',
      since: '2026-11-21T12:30:00.000Z',
      reasonCode: BACKGROUND_WORK_REASON,
      where: { kind: 'room', roomId: 'room-1', title: '任务执行' }
    })
    // Overrides the newer completed queue row of the same turn.
    const done = {
      agentId: 'agy',
      state: 'done' as const,
      since: '2026-11-21T12:31:00Z',
      where: { kind: 'room' as const, roomId: 'room-1', title: '任务执行' }
    }
    expect(aggregateStudioAgentActivity([done, background!])).toEqual([background])
  })

  it('ignores work of sessions no registered Agent owns', () => {
    const work = [{ binding: { ...binding, managedAgentId: 'gone' }, since: 1 }]
    expect(readBackgroundWorkActivity({ work, agents, rooms: null })).toEqual([])
  })
})
