import { expect, it } from 'vitest'
import { approvalPolicyOrganization } from '../studio-messaging/studio-approval-policy.fixture'
import { resolveStudioTicketFeedbackRecipients } from './studio-ticket-feedback-recipients'
it('uses the current reporting line once instead of legacy target copies', () => {
  const snapshot = approvalPolicyOrganization()
  expect(
    resolveStudioTicketFeedbackRecipients(snapshot, 'p1', 'worker', {
      targets: [{ roleId: 'chief', agentId: null }],
      includeSupervisor: true
    })
  ).toEqual([{ roleId: 'manager', agentId: 'bob' }])
})
it('skips a vacant manager and notifies the chief once', () => {
  const snapshot = approvalPolicyOrganization()
  snapshot.agents = snapshot.agents.filter((agent) => agent.agentId !== 'bob')
  expect(resolveStudioTicketFeedbackRecipients(snapshot, 'p1', 'worker', { targets: [] })).toEqual([
    { roleId: 'chief', agentId: 'ceo' }
  ])
})
it('routes the chief notification to the operator without inventing a missing post', () => {
  expect(
    resolveStudioTicketFeedbackRecipients(approvalPolicyOrganization(), null, 'chief', {
      targets: []
    })
  ).toEqual([{ roleId: 'operator', agentId: null, operator: true }])
})
