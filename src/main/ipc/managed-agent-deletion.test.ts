import { describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { deleteManagedAgent } from './managed-agent-deletion'

const agent: ManagedAgentInstance = {
  id: 'gone',
  system: 'claude',
  displayName: 'Gone',
  workspaceId: 'workspace',
  workspacePath: '/work/gone',
  createdAt: '',
  lastOpenedAt: null,
  tabId: null,
  disabled: true
}

function member(roomId: string, agentId: string, status: 'active' | 'left') {
  return {
    schemaVersion: 2 as const,
    roomId,
    agentId,
    role: 'member' as const,
    status,
    joinedAt: '2026-11-06T00:00:00.000Z'
  }
}

function setup(options: { working?: boolean; instance?: ManagedAgentInstance } = {}) {
  const members = new Map([
    ['live', [member('live', 'gone', 'active'), member('live', 'other', 'active')]],
    ['past', [member('past', 'gone', 'left')]],
    ['alone', [member('alone', 'other', 'active')]]
  ])
  const retire = vi.fn((roomId: string) => (roomId === 'alone' ? null : `session-${roomId}`))
  const putMember = vi.fn()
  const removeFromDirectory = vi.fn()
  const deps = {
    instances: () => [options.instance ?? agent],
    removeFromDirectory,
    rooms: () => ({
      listRooms: () => [...members.keys()].map((id) => ({ id, status: 'active' })),
      listMembers: (roomId: string) => members.get(roomId) ?? [],
      listLatestMemberDeliveries: (roomId: string) =>
        options.working && roomId === 'live' ? [{ agentId: 'gone', status: 'working' }] : [],
      putMember,
      conversations: { retire }
    }),
    now: () => new Date('2026-11-06T12:00:00.000Z')
  }
  return { deps, retire, putMember, removeFromDirectory }
}

describe('deleteManagedAgent', () => {
  it('removes the Agent first, then leaves its Rooms and lets go of its sessions', () => {
    const { deps, retire, putMember, removeFromDirectory } = setup()
    const result = deleteManagedAgent(deps, { agentId: 'gone' })
    expect(removeFromDirectory).toHaveBeenCalledWith('gone')
    expect(putMember).toHaveBeenCalledExactlyOnceWith({
      ...member('live', 'gone', 'active'),
      status: 'left',
      leftAt: '2026-11-06T12:00:00.000Z'
    })
    expect(retire).toHaveBeenCalledTimes(2)
    expect(result).toEqual({
      agentId: 'gone',
      roomsLeft: 1,
      sessionsRetired: 2,
      workspacePath: '/work/gone'
    })
  })

  it('refuses an enabled Agent, a working one, and an unready Room runtime without changing anything', () => {
    const enabled = setup({ instance: { ...agent, disabled: false } })
    expect(() => deleteManagedAgent(enabled.deps, { agentId: 'gone' })).toThrow(
      'managed_agent_delete_requires_disabled'
    )
    const working = setup({ working: true })
    expect(() => deleteManagedAgent(working.deps, { agentId: 'gone' })).toThrow(
      'managed_agent_delete_working'
    )
    const unready = setup()
    expect(() =>
      deleteManagedAgent({ ...unready.deps, rooms: () => null }, { agentId: 'gone' })
    ).toThrow('studio_room_runtime_unavailable')
    for (const { removeFromDirectory, putMember, retire } of [enabled, working, unready]) {
      expect(removeFromDirectory).not.toHaveBeenCalled()
      expect(putMember).not.toHaveBeenCalled()
      expect(retire).not.toHaveBeenCalled()
    }
  })

  it('rejects malformed requests', () => {
    expect(() => deleteManagedAgent(setup().deps, { agentId: '' })).toThrow()
    expect(() => deleteManagedAgent(setup().deps, { agentId: 'gone', extra: 1 })).toThrow()
  })
})
