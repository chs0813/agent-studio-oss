import { expect, it } from 'vitest'
import { ticketMemberTaskFixture as fixture } from './n8n-ticket-member-task.fixture'

it('reminds only the dispatching lead, once per stall kind, after no progress', async () => {
  let now = new Date()
  const f = fixture({ now: () => now })
  const task = await f.tasks.createFromTicket(f.taskInput, f.host)
  f.state.status = 'running'
  const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
  await f.authority.refresh(intent.workflowRunId!)
  await f.tasks.reconcileFeedback()
  const before = f.deliver.mock.calls.length
  expect(f.deliver.mock.calls.some(([event]) => event.body?.includes('成员任务提醒'))).toBe(false)

  now = new Date(now.getTime() + 50 * 60_000)
  await f.tasks.reconcileFeedback()
  await f.tasks.reconcileFeedback()
  const reminders = f.deliver.mock.calls
    .slice(before)
    .filter(([event]) => event.body?.includes('成员任务提醒'))
  expect(reminders).toHaveLength(1)
  expect(reminders[0]?.[1]).toBe('coordinator')
  expect(reminders[0]?.[0].body).toContain('只发一次')
  expect(f.tasks.get({ contractId: task.contractId }).ticketState?.stallNotices?.length).toBe(1)
})
