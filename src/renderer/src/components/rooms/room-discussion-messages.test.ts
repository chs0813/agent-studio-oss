import { expect, it, vi } from 'vitest'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { roomDiscussionMessages } from './room-discussion-messages'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))

function events(kind: 'discussion_agenda' | 'discussion_review', body: string): RoomV2Event[] {
  const common = {
    schemaVersion: 2 as const,
    roomId: 'room',
    correlationId: 'start',
    createdAt: '2026-10-31T00:00:00.000Z'
  }
  return [
    {
      ...common,
      id: 'request',
      idempotencyKey: 'request',
      sequence: 1,
      type: 'message',
      actor: { kind: 'operator', id: 'owner' },
      sourceRef: { kind, id: 'start' },
      targetAgentIds: ['host'],
      body: '事项1：路径'
    },
    {
      ...common,
      id: 'reply',
      idempotencyKey: 'reply',
      sequence: 2,
      type: 'message',
      actor: { kind: 'agent', id: 'host' },
      causationId: 'request',
      body
    }
  ]
}
it('shows a readable agenda and preserves host prose without exposing the protocol block', () => {
  const input = events(
    'discussion_agenda',
    '我建议先解决路径。\n```studio-agenda\n{"issues":[{"id":"1","question":"路径","options":["A","B"],"recommendation":"A"}]}\n```'
  )
  const body = roomDiscussionMessages(input).get('reply')!
  expect(body).toContain('我建议先解决路径。')
  expect(body).toContain('候选方案：A；B')
  expect(body).toContain('主持人推荐：A')
  expect(body).not.toContain('studio-agenda')
  expect(
    roomDiscussionMessages(
      input.map((event) =>
        event.id === 'reply' ? { ...event, actor: { kind: 'agent', id: 'other' } } : event
      )
    ).size
  ).toBe(0)
})
it('shows the exact host review result and does not hide invalid output', () => {
  const input = events(
    'discussion_review',
    '```studio-discussion-review\n{"decisions":[{"issueId":"1","continue":false,"reason":"证据足够，保留异议"}]}\n```'
  )
  expect(roomDiscussionMessages(input).get('reply')).toContain('作为普通异议汇报')
  expect(roomDiscussionMessages(input).get('reply')).toContain('证据足够，保留异议')
  expect(roomDiscussionMessages(events('discussion_review', '无结构回复')).size).toBe(0)
})
