import { describe, expect, it } from 'vitest'

import type { AgentStateVisualStatus } from '@/lib/agent-status'
import { summarizeRoomMembers } from './room-member-summary'

function statuses(entries: readonly (readonly [string, AgentStateVisualStatus])[]) {
  return new Map(entries)
}

describe('summarizeRoomMembers', () => {
  it('counts every member in the total even when the host has reported nothing', () => {
    expect(
      summarizeRoomMembers({
        memberIds: ['hermes', 'grok', 'codex'],
        statusByAgentId: statuses([['hermes', 'working']])
      })
    ).toEqual({ total: 3, working: 1, attention: 0 })
  })

  it('separates working from waiting on the operator', () => {
    expect(
      summarizeRoomMembers({
        memberIds: ['hermes', 'grok'],
        statusByAgentId: statuses([
          ['hermes', 'working'],
          ['grok', 'permission']
        ])
      })
    ).toEqual({ total: 2, working: 1, attention: 1 })
  })

  it('does not count finished members, because a finished turn holds nothing up', () => {
    expect(
      summarizeRoomMembers({
        memberIds: ['hermes', 'grok'],
        statusByAgentId: statuses([
          ['hermes', 'done'],
          ['grok', 'done']
        ])
      })
    ).toEqual({ total: 2, working: 0, attention: 0 })
  })

  it('ignores a report for an Agent that is no longer a member', () => {
    expect(
      summarizeRoomMembers({
        memberIds: ['hermes'],
        statusByAgentId: statuses([
          ['hermes', 'working'],
          ['departed', 'working']
        ])
      })
    ).toEqual({ total: 1, working: 1, attention: 0 })
  })

  it('reports an empty room as empty rather than as idle members', () => {
    expect(summarizeRoomMembers({ memberIds: [], statusByAgentId: statuses([]) })).toEqual({
      total: 0,
      working: 0,
      attention: 0
    })
  })
})
