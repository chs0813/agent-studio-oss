import { describe, expect, it, vi } from 'vitest'
import { ticketFollowupFixture as fixture } from './n8n-ticket-member-followup.fixture'

describe('supplementary task message handling', () => {
  it('merges undelivered explanations without interrupting the active turn', async () => {
    const f = await fixture()
    await f.tasks.messageMemberTask(f.note, f.caller)
    await f.finishFirst()
    await f.tasks.messageMemberTask(
      { ...f.note, idempotencyKey: 'note-2', text: '第二条' },
      f.caller
    )
    await f.tasks.messageMemberTask(
      { ...f.note, idempotencyKey: 'note-3', text: '第三条' },
      f.caller
    )
    await f.tasks.reconcileFeedback()
    expect(f.items[0]?.status).toBe('cancelled')
    expect(f.items[1]?.text).toContain(f.note.text)
    expect(f.items[1]?.text.indexOf('第二条')).toBeLessThan(f.items[1]!.text.indexOf('第三条'))
    expect(
      f.tasks.get({ contractId: f.task.contractId }).ticketState?.followups?.at(-1)?.noteIds
    ).toHaveLength(3)
  })
  it('requires fresh native cross-system review for a replaced supplementary result', async () => {
    const f = await fixture(true)
    await f.tasks.messageMemberTask(f.note, f.caller)
    await f.finishFirst()
    const revised = { ...f.draft, commit: 'revised' }
    Object.assign(f.items[0]!, {
      status: 'completed',
      turnId: 'supplement',
      finalMessageId: 'supplement-final'
    })
    f.setFinal(revised)
    await f.tasks.reconcileFeedback()
    expect(f.tasks.get({ contractId: f.task.contractId }).ticketState?.phase).toBe(
      'waiting_followup'
    )
    Object.assign(f.items[1]!, {
      status: 'completed',
      turnId: 'new-review',
      finalMessageId: 'new-review-final'
    })
    f.setFinal({ decision: 'rework', receivedDraft: revised, reasons: '补充结果没有通过' })
    await f.tasks.reconcileFeedback()
    await expect(
      f.tasks.reviewMemberTask(
        { contractId: f.task.contractId, round: 0, verdict: 'accept', note: '不能绕过新初审' },
        f.host
      )
    ).rejects.toThrow('studio_task_independent_review_required')
  })
  it('does not accept or erase a new explanation that arrives while checking review evidence', async () => {
    const f = await fixture(true)
    await f.tasks.messageMemberTask(f.note, f.caller)
    await f.finishFirst()
    const revised = { ...f.draft, commit: 'revised' }
    Object.assign(f.items[0]!, {
      status: 'completed',
      turnId: 'supplement',
      finalMessageId: 'supplement-final'
    })
    f.setFinal(revised)
    await f.tasks.reconcileFeedback()
    const verdict = { decision: 'accept', receivedDraft: revised }
    Object.assign(f.items[1]!, {
      status: 'completed',
      turnId: 'review',
      finalMessageId: 'review-final'
    })
    f.setFinal(verdict)
    await f.tasks.reconcileFeedback()
    let release: ((value: { messageId: string; reply: string }) => void) | undefined
    f.queue.readFinal.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const acceptance = f.tasks.reviewMemberTask(
      { contractId: f.task.contractId, round: 0, verdict: 'accept', note: '核验期间收到新说明' },
      f.host
    )
    await vi.waitFor(() => expect(release).toBeDefined())
    await f.tasks.messageMemberTask(
      { ...f.note, idempotencyKey: 'racing-note', text: '还需补充边界' },
      f.caller
    )
    release!({ messageId: 'review-final', reply: JSON.stringify(verdict) })
    await expect(acceptance).rejects.toThrow('studio_task_not_awaiting_lead')
    expect(f.tasks.get({ contractId: f.task.contractId }).ticketState?.notes?.at(-1)?.text).toBe(
      '还需补充边界'
    )
  })
})
