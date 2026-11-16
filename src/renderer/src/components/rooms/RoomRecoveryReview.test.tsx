// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RoomRecoveryReview } from './RoomRecoveryReview'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
it.each(['failed', 'unconfirmed'] as const)(
  'offers failure closure only for verified terminal failure: %s',
  async (outcome) => {
    const original = window.api
    const reviewRecovery = vi
      .fn()
      .mockResolvedValue({ provider: 'hermes', outcome, replyPreview: null })
    const recoverReply = vi.fn().mockResolvedValue({})
    const onRecovered = vi.fn()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { roomV2: { reviewRecovery, recoverReply } }
    })
    try {
      render(
        <RoomRecoveryReview
          roomId="original-room"
          attentionId="original-attention"
          onRecovered={onRecovered}
        />
      )
      await waitFor(() =>
        expect(reviewRecovery).toHaveBeenCalledWith({
          roomId: 'original-room',
          attentionId: 'original-attention'
        })
      )
      if (outcome === 'failed') {
        const close = await screen.findByText('确认原回合失败')
        expect(screen.queryByText('恢复已核验回信')).toBeNull()
        expect(recoverReply).not.toHaveBeenCalled()
        fireEvent.click(close)
        await waitFor(() =>
          expect(recoverReply).toHaveBeenCalledWith({
            roomId: 'original-room',
            attentionId: 'original-attention'
          })
        )
        await waitFor(() => expect(onRecovered).toHaveBeenCalledOnce())
      } else {
        await screen.findByText('正在核对原会话；确认未收到时只补投一次。')
        expect(screen.queryByText('重新核验')).toBeNull()
        expect(screen.queryByText('确认原回合失败')).toBeNull()
        expect(screen.getByText('取消这一轮（停止后继续）')).toBeTruthy()
        expect(recoverReply).not.toHaveBeenCalled()
      }
    } finally {
      Object.defineProperty(window, 'api', { configurable: true, value: original })
    }
  }
)

it.each(['unconfirmed', 'unsupported'] as const)(
  'lets the operator give up an unprovable turn: %s',
  async (outcome) => {
    const original = window.api
    const reviewRecovery = vi.fn().mockResolvedValue({
      provider: 'grok',
      outcome,
      replyPreview: null,
      executionState: 'exited'
    })
    const recoverReply = vi.fn()
    const abandonDelivery = vi.fn().mockResolvedValue({})
    const onRecovered = vi.fn()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { roomV2: { reviewRecovery, recoverReply, abandonDelivery } }
    })
    try {
      render(<RoomRecoveryReview roomId="room" attentionId="attention" onRecovered={onRecovered} />)
      fireEvent.click(await screen.findByText('取消这一轮（停止后继续）'))
      await waitFor(() =>
        expect(abandonDelivery).toHaveBeenCalledWith({ roomId: 'room', attentionId: 'attention' })
      )
      await waitFor(() => expect(onRecovered).toHaveBeenCalledOnce())
      expect(recoverReply).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'api', { configurable: true, value: original })
    }
  }
)
