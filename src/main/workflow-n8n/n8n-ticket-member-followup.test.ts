import { describe, expect, it } from 'vitest'
import { ticketFollowupFixture as fixture } from './n8n-ticket-member-followup.fixture'

describe('ticket supplementary turns share the review round', () => {
  it('blocks acceptance until a successful supplementary final replaces the first result', async () => {
    const f = await fixture()
    await f.tasks.messageMemberTask(f.note, f.caller)
    await f.finishFirst()
    expect(f.tasks.get({ contractId: f.task.contractId }).ticketState?.phase).toBe(
      'waiting_followup'
    )
    await expect(
      f.tasks.reviewMemberTask(
        { contractId: f.task.contractId, round: 0, verdict: 'accept', note: '过早验收' },
        f.host
      )
    ).rejects.toThrow('studio_task_not_awaiting_lead')
    const followup = f.items[0]!
    Object.assign(followup, {
      status: 'completed',
      turnId: 'followup-turn',
      finalMessageId: 'followup-final'
    })
    f.setFinal({ ...f.draft, title: '追加结果', commit: 'second', tests: '2 passed' })
    await f.tasks.reconcileFeedback()
    const state = f.tasks.get({ contractId: f.task.contractId })
    expect(state).toMatchObject({
      round: 0,
      ticketState: {
        phase: 'awaiting_lead',
        initialResult: { value: { commit: 'first' } },
        result: { value: { commit: 'second' } }
      }
    })
    expect(
      f.kernel
        .listWorkflowReviewIntents()
        .filter((intent) => intent.contractId === f.task.contractId)
    ).toHaveLength(1)
  })
  it('returns a failed supplementary turn to the lead with the sealed first result', async () => {
    const f = await fixture()
    await f.tasks.messageMemberTask(f.note, f.caller)
    await f.finishFirst()
    Object.assign(f.items[0]!, {
      status: 'unknown',
      errorCode: 'native_chat_queue_dispatch_failed'
    })
    await f.tasks.reconcileFeedback()
    const state = f.tasks.get({ contractId: f.task.contractId }).ticketState!
    expect(state.phase).toBe('awaiting_lead')
    expect(state.result?.value.commit).toBe('first')
    expect(state.followups?.[0]?.errorCode).toBe('native_chat_queue_dispatch_failed')
    expect(f.deliver.mock.calls.at(-1)?.[0].body).toContain('native_chat_queue_dispatch_failed')
  })
  it('cancels a late explanation after acceptance and only notifies its sender', async () => {
    const f = await fixture()
    await f.finishFirst()
    await f.tasks.reviewMemberTask(
      { contractId: f.task.contractId, round: 0, verdict: 'accept', note: '通过' },
      f.host
    )
    f.deliver.mockClear()
    await f.tasks.messageMemberTask(f.note, f.caller)
    expect(f.tasks.get({ contractId: f.task.contractId }).ticketState?.notes?.[0]?.status).toBe(
      'cancelled'
    )
    expect(f.queue.enqueueManagedRequest).toHaveBeenCalledOnce()
    expect(f.items[0]).toMatchObject({ binding: f.caller.binding, notificationOnly: true })
    expect(f.deliver).not.toHaveBeenCalled()
  })
})
