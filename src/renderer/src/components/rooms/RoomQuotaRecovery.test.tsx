// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RoomQuotaRecovery } from './RoomQuotaRecovery'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('../sessions/managed-agent-registry', () => ({ readManagedAgentInstances: () => [] }))
afterEach(cleanup)

it('shows both affected messages before confirmation and retains the original attention on failure', async () => {
  const original = window.api
  const previewQuotaRecovery = vi.fn().mockResolvedValue({
    roomTitle: 'Development',
    pausedAt: new Date().toISOString(),
    eventId: 'message',
    agentId: 'agent',
    text: 'original task',
    privateMessages: {
      items: [{ id: 'private-1', sessionId: 'private-session', text: 'private task' }]
    }
  })
  const resumeQuotaDelivery = vi.fn().mockRejectedValue(new Error('native_quota_not_recovered'))
  const onRecovered = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { previewQuotaRecovery, resumeQuotaDelivery } }
  })
  try {
    render(<RoomQuotaRecovery roomId="room" attentionId="attention" onRecovered={onRecovered} />)
    fireEvent.click(screen.getByText('查看待恢复消息'))
    await screen.findByText('agent · original task')
    expect(screen.getByText(/Development · 已暂停/)).toBeTruthy()
    expect(screen.getByText('private-session · private task')).toBeTruthy()
    expect(resumeQuotaDelivery).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('检查额度并继续'))
    await waitFor(() =>
      expect(resumeQuotaDelivery).toHaveBeenCalledWith({
        roomId: 'room',
        attentionId: 'attention',
        expectedPrivateItemIds: ['private-1']
      })
    )
    await screen.findByRole('alert')
    expect(onRecovered).not.toHaveBeenCalled()
    expect(screen.getByText('查看待恢复消息')).toBeTruthy()
  } finally {
    Object.defineProperty(window, 'api', { configurable: true, value: original })
  }
})
