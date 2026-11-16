// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RoomV2Snapshot } from '../../../../shared/room-v2-api-types'
import { RoomMemberStatusPanel } from './RoomMemberStatusPanel'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, options?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (placeholder, key: string) =>
      options?.[key] === undefined ? placeholder : String(options[key])
    )
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const member = (agentId: string): RoomV2Snapshot['members'][number] => ({
  schemaVersion: 2,
  roomId: 'room-1',
  agentId,
  role: 'member',
  status: 'active',
  joinedAt: '2026-10-22T09:00:00.000Z'
})

it('shows how long a member has been working on its Room turn', () => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-10-22T10:02:05.000Z'))
  render(
    <RoomMemberStatusPanel
      members={[member('a'), member('b')]}
      agentById={new Map()}
      statusByAgentId={
        new Map([
          ['a', 'working'],
          ['b', 'done']
        ])
      }
      activityByAgentId={
        new Map([
          ['a', { agentId: 'a', state: 'working', since: '2026-10-22T10:00:00.000Z' }],
          ['b', { agentId: 'b', state: 'done', since: '2026-10-22T09:30:00.000Z' }]
        ])
      }
    />
  )
  expect(screen.getByText('正在工作 · 2 分 5 秒')).toBeTruthy()
  expect(screen.getByText('已完成')).toBeTruthy()
})
