// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudioApprovalPlanSchema } from '../../../../shared/studio-approval-plan'
import { RoomApprovalPlanDetails } from './RoomApprovalPlanDetails'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
it('shows full exact parameters as text inside the original approval message', () => {
  const plan = StudioApprovalPlanSchema.parse({
    reference: { kind: 'document', id: 'docs/plan' },
    projectId: null,
    entries: [
      {
        id: 'one',
        permissionId: 'studio_update_post',
        arguments: { responsibilities: '<script>unsafe()</script>' },
        argumentsHash: 'a'.repeat(64)
      }
    ]
  })
  const { container } = render(<RoomApprovalPlanDetails event={{ approvalPlan: plan }} />)
  expect(screen.getByText('批准清单（完整参数）')).toBeTruthy()
  expect(container.querySelector('pre')?.textContent).toContain('<script>unsafe()</script>')
  expect(container.querySelector('script')).toBeNull()
})
it('shows complete final readback while ordinary messages have no plan controls', () => {
  const { container, rerender } = render(<RoomApprovalPlanDetails event={{}} />)
  expect(container.textContent).toBe('')
  rerender(
    <RoomApprovalPlanDetails
      event={{
        approvalPlanReadback: { organization: { roles: [{ responsibilities: 'x'.repeat(14000) }] } }
      }}
    />
  )
  expect(screen.getByText('方案执行结果与组织读回')).toBeTruthy()
  expect(container.querySelector('pre')?.textContent).toContain('x'.repeat(14000))
})
