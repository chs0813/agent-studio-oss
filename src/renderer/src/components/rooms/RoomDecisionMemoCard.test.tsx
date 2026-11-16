// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { roomDecisionMemos } from '../../../../shared/room-decision-memos'
import { RoomDecisionMemoCard } from './RoomDecisionMemoCard'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, values: Record<string, string> = {}) =>
    Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{{${k}}}`, v), fallback)
}))
vi.mock('@/components/sidebar/comment-markdown-lazy', () => ({
  CommentMarkdownAsync: ({ content }: { content: string }) => <p>{content}</p>
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
afterEach(() => cleanup())

const base = {
  schemaVersion: 2 as const,
  roomId: 'room',
  correlationId: 'c',
  createdAt: '2026-10-28T00:00:00.000Z'
}
const body = [
  '采纳了 Hermes 的意见。',
  '```studio-decision',
  JSON.stringify({
    conclusion: '先 1 条/天',
    items: [
      { title: '选题库', department: '自媒体部', goal: '30 条', acceptance: '30 条可用' },
      { title: '排期', department: '开发部', goal: '定时发布', acceptance: '能定时' }
    ]
  }),
  '```'
].join('\n')
const events: RoomV2Event[] = [
  {
    ...base,
    id: 'ask',
    sequence: 1,
    idempotencyKey: 'ask',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    targetAgentIds: ['chair'],
    sourceRef: { kind: 'discussion_summary', id: 'start' },
    body: '整理'
  },
  {
    ...base,
    id: 'memo',
    sequence: 2,
    idempotencyKey: 'memo',
    type: 'message',
    actor: { kind: 'agent', id: 'chair' },
    causationId: 'ask',
    body
  },
  {
    ...base,
    id: 'other',
    sequence: 3,
    idempotencyKey: 'other',
    type: 'message',
    actor: { kind: 'agent', id: 'someone' },
    causationId: 'ask',
    body
  }
]

describe('decision memo in the Room timeline', () => {
  it('shows only the moderator’s reply as a memo and marks departments still to set up', async () => {
    const memos = roomDecisionMemos(events)
    expect([...memos.keys()]).toEqual(['memo'])
    const approveDecisionMemo = vi.fn(async () => {})
    const createDepartment = vi.fn(async () => ({ unitId: 'media' }))
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        roomV2: { approveDecisionMemo, createDepartment },
        managedAgents: {
          getDirectory: vi.fn(async () => ({
            organizationUnits: [{ id: 'dev', name: '开发部', kind: 'department', parentId: null }]
          }))
        }
      }
    })
    render(
      <RoomDecisionMemoCard roomId="room" eventId="memo" body={body} view={memos.get('memo')!} />
    )
    expect(screen.getByText('采纳了 Hermes 的意见。')).toBeTruthy()
    await waitFor(() => expect(screen.getAllByText('待建')).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: '批准' }))
    await waitFor(() => expect(approveDecisionMemo).toHaveBeenCalledWith('room', 'memo'))
    fireEvent.click(screen.getByRole('button', { name: '建立' }))
    await waitFor(() =>
      expect(createDepartment).toHaveBeenCalledWith({ name: '自媒体部', purpose: '' })
    )
  })

  it('reads the approval back from the timeline', () => {
    const approved = roomDecisionMemos([
      ...events,
      {
        ...base,
        id: 'ok',
        sequence: 4,
        idempotencyKey: 'ok',
        type: 'system',
        actor: { kind: 'operator', id: 'owner' },
        body: 'room.memo.approved:memo'
      }
    ])
    expect(approved.get('memo')?.approved).toBe(true)
  })
})

it('keeps a superseded memo visible but removes its approval action', async () => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      roomV2: { approveDecisionMemo: vi.fn() },
      managedAgents: { getDirectory: async () => ({ organizationUnits: [] }) }
    }
  })
  const continued: RoomV2Event[] = events.map((event) =>
    event.id === 'ask'
      ? { ...event, discussionDecision: { startId: 'start', reviewerAgentId: null, round: 3 } }
      : event
  )
  continued.push({
    ...base,
    id: 'extension',
    idempotencyKey: 'extension',
    sequence: 4,
    type: 'message',
    actor: { kind: 'agent', id: 'chair' },
    sourceRef: { kind: 'approval', id: 'extension' },
    discussionExtension: {
      startId: 'start',
      baseRound: 3,
      issueIds: ['2'],
      rounds: 1,
      reviewerAgentId: null,
      expiresAt: '2026-11-01T00:00:00.000Z'
    }
  })
  const view = roomDecisionMemos(continued).get('memo')!
  expect(view.superseded).toBe(true)
  render(<RoomDecisionMemoCard roomId="room" eventId="memo" body={body} view={view} />)
  expect(await screen.findByText('讨论已继续，等待新的最终纪要')).toBeTruthy()
  expect(document.querySelector('[data-room-memo-approve]')).toBeNull()
})
