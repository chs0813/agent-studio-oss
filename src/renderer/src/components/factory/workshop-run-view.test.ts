import { describe, expect, it } from 'vitest'
import type { N8nExecutionControls } from '../../../../shared/workflow-n8n-execution-controls'
import type { NativeChatQueueItem } from '../../../../shared/native-chat-message-queue'
import { deriveWorkshopRunView } from './workshop-run-view'

const stages = [
  { id: 'ingest', title: '原片入库' },
  { id: 'transcribe', title: '转写与时间轴' },
  {
    id: 'design-table',
    title: '设计表',
    approvalAfter: { id: 'design-approval', prompt: '确认设计表' }
  },
  { id: 'render', title: '最终渲染' }
]

function controls(
  status: string,
  tasks: { nodeId: string; status: NativeChatQueueItem['status']; errorCode?: string }[],
  approval?: string
): N8nExecutionControls {
  const nativeTasks = tasks.map((task) => ({
    identityKey: task.nodeId,
    nodeId: task.nodeId,
    managedAgentId: 'agent-1',
    task: {
      state: 'known' as const,
      id: `q-${task.nodeId}`,
      managedAgentId: 'agent-1',
      status: task.status,
      ...(task.errorCode ? { errorCode: task.errorCode } : {})
    }
  }))
  return {
    execution: {
      id: '42',
      workflowId: 'wf-1',
      status,
      mode: 'webhook',
      startedAt: null,
      stoppedAt: null
    },
    businessApproval: Boolean(approval),
    ...(approval ? { businessApprovalPrompt: approval } : {}),
    nativeTask: nativeTasks[0]?.task ?? { state: 'none' },
    nativeTasks,
    cancellationPending: false
  }
}

describe('deriveWorkshopRunView', () => {
  it('names the failed stage and its queue error, as in a dispatch that never reached the Agent', () => {
    const view = deriveWorkshopRunView(
      controls('error', [
        { nodeId: 'ingest', status: 'failed', errorCode: 'codex_session_archived' }
      ]),
      stages
    )
    expect(view.phase).toBe('failed')
    expect(view.failure).toEqual({ stageId: 'ingest', errorCode: 'codex_session_archived' })
    expect(view.stages.map((stage) => stage.state)).toEqual([
      'failed',
      'pending',
      'pending',
      'pending'
    ])
  })

  it('marks earlier stages done while a later stage runs', () => {
    const view = deriveWorkshopRunView(
      controls('waiting', [{ nodeId: 'transcribe', status: 'working' }]),
      stages
    )
    expect(view.phase).toBe('running')
    expect(view.stages.map((stage) => stage.state)).toEqual([
      'done',
      'running',
      'pending',
      'pending'
    ])
  })

  it('stops at the design review the execution is waiting on', () => {
    const view = deriveWorkshopRunView(
      controls(
        'waiting',
        [{ nodeId: 'design-table', status: 'completed' }],
        '确认设计表\n请查看 outputs/x/design-table/stage-report.json'
      ),
      stages
    )
    expect(view.phase).toBe('awaitingReview')
    expect(view.stages[2]).toMatchObject({ state: 'done', review: { state: 'awaiting' } })
    expect(view.stages[3]!.state).toBe('pending')
    expect(view.reviewPrompt).toContain('确认设计表')
  })

  it('shows every stage and review done after success', () => {
    const view = deriveWorkshopRunView(
      controls('success', [{ nodeId: 'render', status: 'completed' }]),
      stages
    )
    expect(view.phase).toBe('succeeded')
    expect(view.stages.every((stage) => stage.state === 'done')).toBe(true)
    expect(view.stages[2]!.review?.state).toBe('done')
  })

  it('lists the planned stages before the execution is confirmed', () => {
    const view = deriveWorkshopRunView(null, stages)
    expect(view.phase).toBe('starting')
    expect(view.stages[2]!.review).toEqual({ prompt: '确认设计表', state: 'pending' })
  })

  it('never reads as completed while the native task cannot be verified', () => {
    const base = controls('success', [])
    const view = deriveWorkshopRunView({ ...base, nativeTask: { state: 'unverifiable' } }, stages)
    expect(view.phase).toBe('unknown')
    expect(view.stages.some((stage) => stage.state === 'done')).toBe(false)
  })

  it('keeps the error code of a failed task outside the known outline', () => {
    const view = deriveWorkshopRunView(
      controls('error', [
        { nodeId: 'other', status: 'failed', errorCode: 'codex_session_active_writer' }
      ]),
      stages
    )
    expect(view.phase).toBe('failed')
    expect(view.failure).toEqual({ errorCode: 'codex_session_active_writer' })
  })
})
