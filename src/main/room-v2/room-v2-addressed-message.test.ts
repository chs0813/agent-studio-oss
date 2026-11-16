import { afterEach, describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { RoomV2ProductService } from './room-v2-product-service'
import { RoomV2Repository } from './room-v2-repository'
import { requireStoredAddressedEvent, wakeRequest } from './room-v2-native-delivery-records'

const repositories: RoomV2Repository[] = []
afterEach(() => repositories.splice(0).forEach((repository) => repository.close()))
function fixture() {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  const agents: ManagedAgentInstance[] = ['a', 'b', 'outsider'].map((id) => ({
    id,
    system: 'hermes',
    displayName: id,
    workspaceId: 'local',
    workspacePath: '/tmp',
    createdAt: '2026-08-30T08:00:00Z',
    lastOpenedAt: null,
    tabId: null
  }))
  const service = new RoomV2ProductService(repository, { listAgents: () => agents })
  const roomId = service.createRoom({
    title: 'Room',
    defaultPolicy: 'mention_only',
    memberAgentIds: ['a', 'b'],
    idempotencyKey: 'create'
  }).room.id
  return { repository, service, roomId, agents }
}

describe('explicit Room message recipient', () => {
  it('stores one message for multiple recipients and gives each a stable independent wake', () => {
    const { repository, service, roomId } = fixture()
    const request = {
      roomId,
      body: '@a @b Review',
      targetAgentIds: ['b', 'a', 'a'],
      idempotencyKey: 'multi'
    }
    const event = service.appendOperatorMessage(request)
    expect(event.targetAgentIds).toEqual(['a', 'b'])
    expect(service.appendOperatorMessage({ ...request, targetAgentIds: ['a', 'b'] })).toEqual(event)
    expect(
      repository.listEvents(roomId).events.filter((item) => item.type === 'message')
    ).toHaveLength(1)
    const a = requireStoredAddressedEvent(repository, event, undefined, 'a')
    const b = requireStoredAddressedEvent(repository, event, undefined, 'b')
    expect(wakeRequest(a).wakeId).not.toBe(wakeRequest(b).wakeId)
    expect(wakeRequest(a).correlation.causationId).toBe(event.id)
    expect(() => requireStoredAddressedEvent(repository, event, undefined, 'outsider')).toThrow()
    expect(() => service.appendOperatorMessage({ ...request, targetAgentIds: ['a'] })).toThrow(
      'room_event_idempotency_conflict'
    )
  })

  it('rejects the entire recipient set before storing if a member is unavailable', () => {
    const { repository, service, roomId } = fixture()
    expect(() =>
      service.appendOperatorMessage({
        roomId,
        body: 'Hello',
        targetAgentIds: ['a', 'outsider'],
        idempotencyKey: 'bad-multi'
      })
    ).toThrow('room_message_target_unavailable')
    expect(repository.getEventByIdempotencyKey(roomId, 'bad-multi')).toBeNull()
  })

  it('persists the addressed agent in the intent and rejects target-changing replay', () => {
    const { repository, service, roomId } = fixture()
    const request = { roomId, body: 'Review this', targetAgentId: 'a', idempotencyKey: 'message' }
    const event = service.appendOperatorMessage(request)
    expect(event.subjectAgentId).toBe('a')
    expect(service.appendOperatorMessage(request)).toEqual(event)
    expect(repository.getEventByIdempotencyKey(roomId, 'message')).toEqual(event)
    expect(() => service.appendOperatorMessage({ ...request, targetAgentId: 'b' })).toThrow(
      'room_event_idempotency_conflict'
    )
    expect(repository.listDeliveries(event.id)).toEqual([])
  })

  it('keeps an ordinary text mention record-only', () => {
    const { service, roomId } = fixture()
    expect(
      service.appendOperatorMessage({ roomId, body: '@a hello', idempotencyKey: 'message' })
        .subjectAgentId
    ).toBeUndefined()
  })

  it('rejects inactive, unregistered, outsider and duplicate identities before appending', () => {
    const { repository, service, roomId, agents } = fixture()
    const request = { roomId, body: 'Review this', idempotencyKey: 'message' }
    expect(() => service.appendOperatorMessage({ ...request, targetAgentId: 'outsider' })).toThrow(
      'room_message_target_unavailable'
    )
    repository.putMember({
      ...repository.listMembers(roomId).find((member) => member.agentId === 'a')!,
      status: 'left'
    })
    expect(() => service.appendOperatorMessage({ ...request, targetAgentId: 'a' })).toThrow(
      'room_message_target_unavailable'
    )
    agents.push({ ...agents.find((agent) => agent.id === 'b')! })
    expect(() => service.appendOperatorMessage({ ...request, targetAgentId: 'b' })).toThrow(
      'room_message_target_unavailable'
    )
    expect(() => service.appendOperatorMessage({ ...request, targetAgentId: 'missing' })).toThrow(
      'room_message_target_unavailable'
    )
    expect(repository.getEventByIdempotencyKey(roomId, 'message')).toBeNull()
  })
})
