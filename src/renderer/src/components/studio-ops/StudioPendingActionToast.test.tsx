// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { StudioPendingAction } from '../../../../shared/studio-pending-actions'
import { StudioPendingActionToast } from './StudioPendingActionToast'

const mocks = vi.hoisted(() => ({ snapshot: vi.fn(), refresh: vi.fn() }))
vi.mock('./use-studio-pending-actions', () => ({
  useStudioPendingActions: mocks.snapshot,
  refreshStudioPendingActions: mocks.refresh
}))
vi.mock('@/i18n/i18n', () => ({
  getIntlLocale: () => 'zh-CN',
  translate: (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace('{{count}}', String(values?.count ?? ''))
}))
const original = window.api
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})

const approval: StudioPendingAction = {
  id: 'approval-1',
  priority: 'approval',
  actor: 'Claude · CEO',
  location: '总管',
  summary: '申请新增常驻员工',
  source: 'rooms',
  since: new Date().toISOString(),
  timeBasis: 'source',
  target: {
    kind: 'room_attention',
    roomId: 'room-1',
    attentionId: 'approval-1',
    action: 'studio_approval',
    category: 'approval_required'
  }
}

it('decides an approval from the notice itself', async () => {
  const decideApproval = vi.fn().mockResolvedValue('decided')
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { decideApproval } }
  })
  mocks.snapshot.mockReturnValue({ items: [approval], unavailableSources: [] })
  const onClose = vi.fn()
  render(
    <StudioPendingActionToast
      ids={['approval-1']}
      onOpen={vi.fn()}
      onOpenList={vi.fn()}
      onClose={onClose}
    />
  )
  expect(screen.getByText('申请新增常驻员工')).toBeTruthy()
  fireEvent.click(screen.getByText('批准'))
  await waitFor(() =>
    expect(decideApproval).toHaveBeenCalledWith({
      roomId: 'room-1',
      attentionId: 'approval-1',
      decision: 'approve'
    })
  )
  expect(mocks.refresh).toHaveBeenCalled()
})

it('closes once every item it showed was handled', () => {
  mocks.snapshot.mockReturnValue({ items: [], unavailableSources: [] })
  const onClose = vi.fn()
  render(
    <StudioPendingActionToast
      ids={['gone']}
      onOpen={vi.fn()}
      onOpenList={vi.fn()}
      onClose={onClose}
    />
  )
  expect(onClose).toHaveBeenCalled()
})
