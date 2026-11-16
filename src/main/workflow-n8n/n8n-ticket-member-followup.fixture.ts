import { vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ticketMemberTaskFixture } from './n8n-ticket-member-task.fixture'
import { completeReviewFixture } from './n8n-review-output.fixture'
import type {
  NativeChatQueueItem,
  NativeChatQueueSnapshot
} from '../../shared/native-chat-message-queue'
import type { NativeChatQueueEnqueueInput } from '../native-chat/native-chat-message-queue-identity'

export async function ticketFollowupFixture(
  nativeReview = false,
  options: Parameters<typeof ticketMemberTaskFixture>[0] = {}
) {
  const items: NativeChatQueueItem[] = []
  let final = ''
  const queue = {
    list: (
      scope: Pick<NativeChatQueueSnapshot, 'hostKey' | 'binding'>
    ): NativeChatQueueSnapshot => ({
      ...scope,
      items: items.filter((item) => item.binding.sessionId === scope.binding.sessionId)
    }),
    enqueueManagedRequest: vi.fn((input: NativeChatQueueEnqueueInput) => {
      const item = {
        ...input,
        id: `followup-${items.length}`,
        status: 'queued' as const,
        createdAt: '2026-11-07T00:00:00Z',
        updatedAt: '2026-11-07T00:00:00Z'
      }
      items.push(item)
      return item
    }),
    cancelQueued: vi.fn((_scope: unknown, id: string) => {
      const item = items.find((entry) => entry.id === id)!
      item.status = 'cancelled'
      return item
    }),
    readFinal: vi.fn(async (item: NativeChatQueueItem) => ({
      messageId: item.finalMessageId!,
      reply: final
    }))
  }
  const f = ticketMemberTaskFixture({ ...options, memberQueue: () => queue })
  const task = await f.tasks.createFromTicket(
    { ...f.taskInput, ...(nativeReview ? { reviewerRoleId: 'reviewer' } : {}) },
    f.host
  )
  const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
  const binding = f.kernel.getN8nReviewLaunch(intent.workflowRunId!)!.targets[0]!.binding
  const caller = {
    binding: { ...binding, managedAgentId: 'coordinator', sessionId: 'coordinator-room' },
    isCurrent: () => true
  }
  const draft = {
    title: '首轮',
    body: '首轮交付',
    artifactPath: 'report.json',
    report: { summary: '完成', verification: '1 passed', openIssues: [] },
    branch: 'local/task',
    commit: 'first',
    tests: '1 passed'
  }
  async function finishFirst() {
    const evidenceItems: NativeChatQueueItem[] = []
    const launch = f.kernel.getN8nReviewLaunch(intent.workflowRunId!)!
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
      evidenceItems,
      '-first'
    )
    if (nativeReview) {
      await completeReviewFixture(
        f,
        intent.workflowRunId!,
        'reviewer',
        launch.definition.nodes[1]!.task!.prompt.replace('{{draft}}', JSON.stringify(draft)),
        { decision: 'accept', receivedDraft: draft },
        evidenceItems,
        '-review'
      )
    }
    f.state.status = 'success'
    await f.authority.refresh(intent.workflowRunId!)
    await f.tasks.reconcileFeedback()
  }
  const note = { contractId: task.contractId, text: '再补一条边界测试', idempotencyKey: 'note-1' }
  return {
    ...f,
    task,
    caller,
    note,
    queue,
    items,
    draft,
    finishFirst,
    setFinal: (value: unknown) => {
      final = JSON.stringify(value)
    }
  }
}
