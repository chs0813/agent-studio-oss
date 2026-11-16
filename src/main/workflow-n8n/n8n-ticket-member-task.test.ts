import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ticketMemberTaskFixture as fixture } from './n8n-ticket-member-task.fixture'
import { completeReviewFixture } from './n8n-review-output.fixture'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

describe('ticket member task lead review', () => {
  it('creates and starts one executor without a project, grant or independent reviewer', async () => {
    const f = fixture()
    const task = await f.tasks.createFromTicket(f.taskInput, f.host)
    expect(task).toMatchObject({
      projectId: null,
      ticketId: 'member-ticket',
      intentStatus: 'dispatched'
    })
    const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
    expect(intent.n8nTask?.definition.nodes.map((node) => node.id)).toEqual(['executor'])
    expect(intent.claim?.coordinator).toHaveProperty('ticketId', 'member-ticket')
    expect(f.grants.list(f.room.id)).toEqual([])
    expect(f.kernel.tickets.get('member-ticket')?.taskContractIds).toContain(task.contractId)
    await f.tasks.createFromTicket(f.taskInput, f.host)
    expect(
      f.kernel.listN8nReviewLaunches().filter((launch) => launch.intentId === intent.intentId)
    ).toHaveLength(1)
  })
  it('returns a concrete denial and saves no task for an ordinary member', async () => {
    const f = fixture()
    await expect(
      f.tasks.createFromTicket(f.taskInput, {
        ...f.host,
        authorization: { ...f.host.authorization, agentId: 'executor' }
      })
    ).rejects.toThrow('studio_task_lead_required')
    expect(f.kernel.tickets.get('member-ticket')?.taskContractIds).toEqual([])
  })
  it.each(['accept', 'rework'] as const)(
    'preserves native cross-system preliminary review: %s',
    async (verdict) => {
      const f = fixture()
      const task = await f.tasks.createFromTicket(
        { ...f.taskInput, reviewerRoleId: 'reviewer' },
        f.host
      )
      const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
      const launch = f.kernel.getN8nReviewLaunch(intent.workflowRunId!)!
      expect(launch.targets.map((entry) => entry.role)).toEqual(['executor', 'reviewer'])
      const items: NativeChatQueueItem[] = []
      const draft = {
        title: '结果',
        body: '真实初审产物',
        artifactPath: 'report.json',
        report: { summary: '完成', verification: '测试通过', openIssues: [] },
        branch: 'local/task',
        commit: 'abcdef',
        tests: '1 passed'
      }
      writeFileSync(
        join(f.agents.find((agent) => agent.id === 'executor')!.workspacePath!, 'report.json'),
        JSON.stringify(draft)
      )
      await completeReviewFixture(
        f,
        intent.workflowRunId!,
        'executor',
        launch.definition.nodes[0]!.task!.prompt.replace(
          '{{roundInput}}',
          JSON.stringify(launch.roundInput)
        ),
        draft,
        items
      )
      await completeReviewFixture(
        f,
        intent.workflowRunId!,
        'reviewer',
        launch.definition.nodes[1]!.task!.prompt.replace('{{draft}}', JSON.stringify(draft)),
        {
          decision: verdict,
          receivedDraft: draft,
          ...(verdict === 'rework' ? { reasons: ['尚缺测试'] } : {})
        },
        items
      )
      f.state.status = 'success'
      await f.authority.refresh(intent.workflowRunId!)
      await f.tasks.reconcileFeedback()
      expect(f.tasks.get({ contractId: task.contractId }).ticketState?.review?.verdict).toBe(
        verdict
      )
      const decision = f.tasks.reviewMemberTask(
        { contractId: task.contractId, round: 0, verdict: 'accept', note: '负责人确认' },
        f.host
      )
      if (verdict === 'rework') {
        await expect(decision).rejects.toThrow('studio_task_independent_review_required')
      } else {
        expect((await decision).ticketState?.phase).toBe('accepted')
      }
      expect(f.grants.list(f.room.id)).toEqual([])
    }
  )
  it('wakes the lead, returns once, then accepts idempotently without a reviewer session or DM', async () => {
    const f = fixture()
    const task = await f.tasks.createFromTicket(f.taskInput, f.host)
    const items: NativeChatQueueItem[] = []
    async function finish(round: number) {
      const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, round)!
      const launch = f.kernel.getN8nReviewLaunch(intent.workflowRunId!)!
      const draft = {
        title: '结果',
        body: `round ${round}`,
        artifactPath: 'report.json',
        report: { summary: '完成', verification: '测试通过', openIssues: [] },
        branch: 'local/task',
        commit: 'abcdef',
        tests: '1 passed'
      }
      writeFileSync(
        join(f.agents.find((agent) => agent.id === 'executor')!.workspacePath!, 'report.json'),
        JSON.stringify(draft)
      )
      await completeReviewFixture(
        f,
        intent.workflowRunId!,
        'executor',
        launch.definition.nodes[0]!.task!.prompt.replace(
          '{{roundInput}}',
          JSON.stringify(launch.roundInput)
        ),
        draft,
        items,
        `-${round}`
      )
      f.state.status = 'success'
      await f.authority.refresh(intent.workflowRunId!)
      await f.tasks.reconcileFeedback()
      return f.tasks.get({ contractId: task.contractId })
    }
    expect((await finish(0)).ticketState?.phase).toBe('awaiting_lead')
    expect(f.deliver.mock.calls.at(-1)?.[0].body).toContain('studio_review_member_task')
    const decision = {
      contractId: task.contractId,
      round: 0,
      verdict: 'rework' as const,
      note: '补充边界测试'
    }
    f.state.status = 'running'
    f.state.executionId = 'rework-execution'
    await f.tasks.reviewMemberTask(decision, f.host)
    const second = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 1)!
    expect(f.kernel.getN8nReviewLaunch(second.workflowRunId!)?.roundInput.reasons).toBe(
      '补充边界测试'
    )
    await f.tasks.reviewMemberTask(decision, f.host)
    expect(
      f.kernel.listN8nReviewLaunches().filter((launch) => launch.intentId === second.intentId)
    ).toHaveLength(1)
    expect((await finish(1)).ticketState?.phase).toBe('awaiting_lead')
    const accepted = await f.tasks.reviewMemberTask(
      { ...decision, round: 1, verdict: 'accept', note: '验收通过' },
      f.host
    )
    expect(accepted.ticketState).toMatchObject({
      phase: 'accepted',
      decision: { taskId: task.contractId, round: 1, verdict: 'accept', agentId: 'coordinator' }
    })
    expect(
      accepted.ticketHistory?.map((entry) => ({ round: entry.round, phase: entry.state?.phase }))
    ).toEqual([
      { round: 0, phase: 'returned' },
      { round: 1, phase: 'accepted' }
    ])
    expect(
      f.kernel.directMessages.countPairSince('coordinator', 'executor', '1970-01-01T00:00:00Z')
    ).toBe(0)
    expect(f.kernel.getWorkflowReviewContract(task.contractId)).toBeNull()
    expect(f.grants.list(f.room.id)).toEqual([])
  })
})
