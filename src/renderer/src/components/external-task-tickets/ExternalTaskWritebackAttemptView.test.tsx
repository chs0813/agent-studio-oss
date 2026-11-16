// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type { StudioExternalWritebackAttempt } from '../../../../shared/studio-external-task-writeback'
import { externalSource } from './external-task-ticket.fixture'
import { ExternalTaskWritebackAttemptView } from './ExternalTaskWritebackAttemptView'
const digest = 'a'.repeat(64)
const attempt: StudioExternalWritebackAttempt = {
  action: {
    kind: 'external_task_writeback',
    ticketId: 'ticket',
    attemptId: '00000000-0000-4000-8000-000000000001',
    roomId: 'department',
    sourceHash: digest,
    deliveryHash: digest,
    actionHash: digest
  },
  source: {
    kind: 'external_issue',
    context: externalSource,
    item: { kind: 'issue', id: '42' },
    url: 'https://git.example/issues/42',
    providerItemId: 'immutable'
  },
  intent: { kind: 'comment', summary: 'Delivered' },
  body: 'Frozen report',
  status: 'sending',
  approvalRequestId: 'request',
  approvalDecisionId: 'approved-decision',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z'
}
beforeEach(async () => {
  await i18n.changeLanguage('en')
})
afterEach(cleanup)
it('shows approved sending and confirmed-without-receipt as unpublished, until the original owner returns a receipt', () => {
  const view = render(<ExternalTaskWritebackAttemptView attempt={attempt} />)
  expect(screen.queryByText('Published with provider receipt')).toBeNull()
  expect(screen.getByText('Approved; publication is not confirmed')).toBeTruthy()
  view.rerender(
    <ExternalTaskWritebackAttemptView
      attempt={{ ...attempt, status: 'blocked', blocker: 'preflight_unverifiable' }}
    />
  )
  expect(
    screen.getByText('Approved; source or execution conditions need verification before sending.')
  ).toBeTruthy()
  expect(screen.queryByText('Published with provider receipt')).toBeNull()
  view.rerender(<ExternalTaskWritebackAttemptView attempt={{ ...attempt, status: 'confirmed' }} />)
  expect(screen.queryByText('Published with provider receipt')).toBeNull()
  view.rerender(
    <ExternalTaskWritebackAttemptView
      attempt={{
        ...attempt,
        status: 'confirmed',
        receipt: { id: 'receipt-1', url: 'https://git.example/comment/1' }
      }}
    />
  )
  expect(screen.getByText('Published with provider receipt')).toBeTruthy()
  expect(screen.getByText(/receipt-1/)).toBeTruthy()
})
