// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RoomStudioApprovalReview } from './RoomStudioApprovalReview'
import { RoomMentionGrantReview } from './RoomMentionGrantReview'

const info = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { info } }))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
const original = window.api
afterEach(() => {
  cleanup()
  info.mockClear()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
it.each([RoomStudioApprovalReview, RoomMentionGrantReview])(
  'reports an earlier decision from the original Room card',
  async (Review) => {
    const decide = vi.fn().mockResolvedValue('already_handled')
    const refresh = vi.fn()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { roomV2: { decideApproval: decide, decideMentionGrant: decide } }
    })
    render(<Review roomId="room" attentionId="attention" onDecided={refresh} />)
    fireEvent.click(screen.getAllByRole('button')[0])
    await waitFor(() => expect(info).toHaveBeenCalledWith('已被处理'))
    expect(refresh).toHaveBeenCalledOnce()
    expect(decide).toHaveBeenCalledOnce()
  }
)

it('lets the user revoke unused plan approval instead of approving the held card twice', async () => {
  const decide = vi.fn().mockResolvedValue('applied')
  const refresh = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { decideApproval: decide } }
  })
  render(
    <RoomStudioApprovalReview
      roomId="room"
      attentionId="plan"
      planState="active"
      onDecided={refresh}
    />
  )
  expect(screen.queryByRole('button', { name: /^批准$/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '撤销剩余批准' }))
  await waitFor(() =>
    expect(decide).toHaveBeenCalledWith({ roomId: 'room', attentionId: 'plan', decision: 'revoke' })
  )
  expect(refresh).toHaveBeenCalledOnce()
})
it('does not offer another approval or revoke action while a revoked plan awaits original results', () => {
  render(<RoomStudioApprovalReview roomId="room" attentionId="plan" planState="revoked" />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByText('剩余批准已失效，等待原调用结算')).toBeTruthy()
})
