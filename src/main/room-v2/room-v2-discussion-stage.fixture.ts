import { expect, vi } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import { setRoomModerator } from './room-v2-moderator'

export const agenda =
  '```studio-agenda\n{"issues":[{"id":"1","question":"路径","options":["A","B"],"recommendation":"A"},{"id":"2","question":"时间","options":["今天","明天"],"recommendation":"明天"}]}\n```'
export async function setupDiscussionStages() {
  const f = await roomToolFixture()
  f.peer.complete(f.session('a'), '收到')
  await vi.waitFor(() =>
    expect(
      f.runtime.repository.listDeliveries('kick').every((item) => item.status === 'completed')
    ).toBe(true)
  )
  await new Promise((resolve) => setTimeout(resolve, 120))
  const room = f.runtime.repository.getRoom('room-a')!
  f.runtime.repository.updateRoomWithEvent(
    { ...room, mode: 'discussion', discussionMaxMessages: 20 },
    {
      schemaVersion: 2,
      id: 'settings',
      idempotencyKey: 'settings',
      roomId: room.id,
      type: 'system',
      actor: { kind: 'operator', id: 'owner' },
      correlationId: 'settings',
      body: 'room.updated',
      createdAt: new Date().toISOString()
    }
  )
  setRoomModerator(f.runtime.repository, room.id, 'a', new Date())
  const start = f.runtime.repository.appendEvent({
    schemaVersion: 2,
    id: 'discussion',
    idempotencyKey: 'discussion',
    roomId: room.id,
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    correlationId: 'discussion',
    targetAgentIds: ['a', 'b'],
    body: '评估路径和上线时间',
    createdAt: new Date().toISOString()
  }).event
  await Promise.all(['a', 'b'].map((id) => f.runtime.deliver(start, id)))
  const turns = () => f.peer.writes.filter((frame) => frame.method === 'turn/start')
  await vi.waitFor(() => expect(turns()).toHaveLength(3))
  const reply = (id: string, body: string) =>
    f.peer.complete(f.runtime.repository.getConversationBinding(room.id, id)!.sessionRef, body)
  const events = () => f.runtime.repository.listEvents(room.id).events
  const waitStage = async (kind: string) => {
    await vi.waitFor(() =>
      expect(events().some((event) => event.sourceRef?.kind === kind)).toBe(true)
    )
    return events().findLast((event) => event.sourceRef?.kind === kind)!
  }
  return { ...f, reply, turns, events, waitStage }
}
