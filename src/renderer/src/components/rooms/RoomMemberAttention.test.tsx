// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RoomMemberAttention } from './RoomMemberAttention'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)

it('distinguishes permission reconnect from an unknown execution outcome', () => {
  render(
    <RoomMemberAttention
      activity={{
        agentId: 'a',
        state: 'attention',
        since: '',
        reasonCode: 'permission_reconnect'
      }}
    />
  )
  expect(screen.getByText('工具权限已变更，需要重新连接会话')).toBeTruthy()
  expect(screen.queryByText('执行结果尚未确认')).toBeNull()
})

it('opens and focuses the linked recovery card without invoking recovery', () => {
  render(
    <>
      <RoomMemberAttention
        activity={{
          agentId: 'a',
          state: 'attention',
          since: '',
          reasonCode: 'outcome_unknown',
          attentionId: 'exact'
        }}
      />
      <details data-testid="attention-section">
        <summary>Attention</summary>
        <div id="room-attention-exact" tabIndex={-1}>
          Recovery
        </div>
      </details>
    </>
  )
  const card = screen.getByText('Recovery')
  card.scrollIntoView = vi.fn()
  expect(screen.getByText('执行结果尚未确认')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '查看处理方式' }))
  expect(screen.getByTestId('attention-section').hasAttribute('open')).toBe(true)
  expect(document.activeElement).toBe(card)
})

it('does not offer a recovery action without an associated attention item', () => {
  render(
    <RoomMemberAttention
      activity={{ agentId: 'a', state: 'attention', since: '', reasonCode: 'delivery_held' }}
    />
  )
  expect(screen.getByText('投递已暂停')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})
