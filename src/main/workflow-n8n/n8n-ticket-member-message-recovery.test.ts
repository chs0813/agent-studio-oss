import { directMessagesFixture } from '../studio-messaging/studio-direct-messages.fixture'
import { describe, expect, it, vi } from 'vitest'
import { ticketFollowupFixture as fixture } from './n8n-ticket-member-followup.fixture'

describe('member task message recovery', () => {
  it('follows the queued supplementary turn after restart instead of sending it again', async () => {
    const f = await fixture()
    await f.tasks.messageMemberTask(f.note, f.caller)
    await f.finishFirst()
    const recovered = f.reopenTasks()
    await recovered.reconcileFeedback()
    expect(f.queue.enqueueManagedRequest).toHaveBeenCalledOnce()
    expect(
      recovered.get({ contractId: f.task.contractId }).ticketState?.followups?.[0]?.queueItemId
    ).toBe(f.items[0]?.id)
  })
  it('combines worker questions while the lead is busy and wakes the lead once when idle', async () => {
    let busy = true
    const f = await fixture(false, { hasActiveDelivery: () => busy })
    const binding = f.kernel.getN8nReviewLaunch(f.task.workflowRunId!)!.targets[0]!.binding
    const worker = { binding, isCurrent: () => true }
    await f.tasks.messageMemberTask({ ...f.note, text: '第一个问题' }, worker)
    await f.tasks.messageMemberTask(
      { ...f.note, text: '第二个问题', idempotencyKey: 'question-2' },
      worker
    )
    await f.tasks.reconcileFeedback()
    expect(f.deliver).not.toHaveBeenCalled()
    busy = false
    await f.tasks.reconcileFeedback()
    expect(f.deliver).toHaveBeenCalledOnce()
    expect(f.deliver.mock.calls[0]?.[0].body).toContain('2 条问题')
    expect(f.queue.enqueueManagedRequest).not.toHaveBeenCalled()
    await f.tasks.reconcileFeedback()
    expect(f.deliver).toHaveBeenCalledOnce()
  })
  it('keeps unanswered questions across a returned round', async () => {
    let busy = true
    const f = await fixture(false, { hasActiveDelivery: () => busy })
    const binding = f.kernel.getN8nReviewLaunch(f.task.workflowRunId!)!.targets[0]!.binding
    await f.tasks.messageMemberTask(
      { ...f.note, text: '请确认边界' },
      { binding, isCurrent: () => true }
    )
    await f.finishFirst()
    f.deliver.mockClear()
    f.state.status = 'running'
    f.state.executionId = 'returned-execution'
    await f.tasks.reviewMemberTask(
      { contractId: f.task.contractId, round: 0, verdict: 'rework', note: '补测试' },
      f.host
    )
    busy = false
    await f.tasks.reconcileFeedback()
    expect(f.deliver.mock.calls.some(([event]) => event.body?.includes('请确认边界'))).toBe(true)
    expect(
      f.tasks.get({ contractId: f.task.contractId }).ticketHistory?.[0]?.state?.notes?.[0]?.status
    ).toBe('sent')
  })
  it('links private-message status only to the task that owns the frozen caller session', async () => {
    const f = await fixture()
    const d = directMessagesFixture()
    try {
      const sent = await d.service.send(d.caller, 'to', '任务异议')
      const row = d.repository.directMessages.get(sent.dmId)!
      expect(f.tasks.recordDirectMessageStatus(row)).toBe(false)
      const binding = f.kernel.getN8nReviewLaunch(f.task.workflowRunId!)!.targets[0]!.binding
      expect(f.tasks.recordDirectMessageStatus({ ...row, callerBinding: binding })).toBe(true)
      expect(f.tasks.get({ contractId: f.task.contractId }).ticketState?.directMessages).toEqual([
        { dmId: row.dmId, status: row.status, errorCode: null }
      ])
    } finally {
      d.close()
    }
  })
  it('withdraws queued explanations on cancellation, without aborting a running turn', async () => {
    const f = await fixture()
    const abort = vi.spyOn(f.adapter, 'abort')
    await f.tasks.messageMemberTask(f.note, f.caller)
    await f.finishFirst()
    await f.tasks.reviewMemberTask(
      { contractId: f.task.contractId, round: 0, verdict: 'cancel', note: '任务已取消' },
      f.host
    )
    expect(f.items[0]?.status).toBe('cancelled')
    expect(f.items[1]).toMatchObject({ notificationOnly: true, binding: f.caller.binding })
    expect(abort).not.toHaveBeenCalled()
  })
  it('retains uncertainty after an unacknowledged in-place instruction instead of replaying it', async () => {
    const f = await fixture()
    const binding = f.kernel.getN8nReviewLaunch(f.task.workflowRunId!)!.targets[0]!.binding
    f.items.push({
      id: 'base-active',
      idempotencyKey: 'base-active',
      hostKey: 'local',
      binding,
      text: '原任务',
      status: 'working',
      turnId: 'base-turn',
      createdAt: f.now,
      updatedAt: f.now
    })
    const append = vi.fn(async () => {
      throw new Error('connection_lost')
    })
    Object.assign(f.queue, { appendToActiveTurn: append })
    await f.tasks.messageMemberTask(f.note, f.caller)
    expect(append).toHaveBeenCalledOnce()
    await f.finishFirst()
    expect(f.queue.enqueueManagedRequest).not.toHaveBeenCalled()
    expect(f.tasks.get({ contractId: f.task.contractId }).ticketState?.notes?.[0]?.status).toBe(
      'unknown'
    )
    expect(f.deliver.mock.calls.at(-1)?.[0].body).toContain('studio_task_note_merge_unverifiable')
  })
})
