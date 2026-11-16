// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RoomStudioApprovalReview } from './RoomStudioApprovalReview'
import { hireRuleExceptionLine } from '../../../../shared/studio-hire-request'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
const original = window.api
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
it.each([false, true])(
  'shows the exception reason and user-specified flag before approval (%s)',
  async (userSpecified) => {
    const reason = '特殊平台适配需要该系统'
    const body = hireRuleExceptionLine({ ruleException: { reason, userSpecified } })
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        roomV2: {
          listApprovals: vi.fn(async () => [{ roomId: 'r', attentionId: 'a', body }]),
          decideApproval: vi.fn()
        }
      }
    })
    render(<RoomStudioApprovalReview roomId="r" attentionId="a" detail={body} />)
    expect(await screen.findByText(new RegExp(reason))).toBeTruthy()
    expect(screen.getByText(new RegExp(userSpecified ? '用户指定' : '特殊情况'))).toBeTruthy()
    expect(screen.getByText(/须由用户审批，总管不能代批/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '批准' })).toBeTruthy()
  }
)
it('loads the original approval bodies once for multiple cards on the approval page', async () => {
  const { RoomFactsPanel } = await import('./RoomFactsPanel')
  const { RoomV2Schema, RoomV2AttentionItemSchema } =
    await import('../../../../shared/room-v2-types')
  const at = '2026-11-08T00:00:00Z'
  const room = RoomV2Schema.parse({
    schemaVersion: 2,
    id: 'r',
    idempotencyKey: 'r',
    kind: 'group',
    title: '审批',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'user' },
    createdAt: at,
    updatedAt: at
  })
  const body = hireRuleExceptionLine({
    ruleException: { reason: '招聘特殊系统的理由', userSpecified: true }
  })
  const list = vi.fn(async () =>
    ['a', 'b'].map((id) => ({
      roomId: 'r',
      attentionId: `studio-approval-${id}`,
      body: `${body} ${id}`
    }))
  )
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { listApprovals: list } }
  })
  const attentionItems = ['a', 'b'].map((id) =>
    RoomV2AttentionItemSchema.parse({
      schemaVersion: 2,
      id: `studio-approval-${id}`,
      roomId: 'r',
      source: { kind: 'event', id },
      category: 'approval_required',
      status: 'open',
      createdAt: at,
      updatedAt: at
    })
  )
  render(<RoomFactsPanel snapshot={{ room, members: [], attentionItems }} standalone />)
  expect(await screen.findAllByText(/招聘特殊系统的理由/)).toHaveLength(2)
  expect(list).toHaveBeenCalledOnce()
})
