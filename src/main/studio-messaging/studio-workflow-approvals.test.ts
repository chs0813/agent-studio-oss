import { expect, it, vi } from 'vitest'
import type { StudioWorkflowApprovalAction } from '../../shared/studio-workflow-approval'
import { ticketApprovalsFixture } from '../studio-tickets/studio-ticket-approvals.fixture'

const action: StudioWorkflowApprovalAction = {
  schemaVersion: 1,
  ticketId: 'workflow-ticket',
  workflowRunId: 'workflow-run',
  nodeId: 'review',
  gateId: 'original-gate',
  agentId: 'lead',
  roomId: 'dev-room',
  sourceHash: 'a'.repeat(64)
}

it('routes an original workflow gate through WP16 and continues its owner once without waking free chat', () => {
  const f = ticketApprovalsFixture('operator')
  const decided = vi.fn()
  const unregister = f.approvals.registerWorkflowApprovalOwner({
    workflowApprovalSource: () => ({
      action,
      title: 'Review work',
      detail: 'Original question',
      projectId: null,
      resource: { owner: 'native_workflow', gateId: action.gateId }
    }),
    workflowApprovalDecided: decided,
    workflowApprovalReconcile: () => {}
  })
  try {
    const entry = f.approvals.requestWorkflowApproval(action)
    const attention = f.repository
      .listAttentionItems(entry.roomId)
      .find((item) => item.id === entry.attentionId)
    if (!attention) {
      throw new Error('missing original attention')
    }
    const request = f.repository.getEventById(entry.roomId, attention.source.id)
    expect(request?.workflowApprovalAction).toEqual(action)
    expect(request?.approvalRecord?.kind).toBe('workflow')
    f.approvals.decide({
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: 'approve'
    })
    expect(decided).toHaveBeenCalledOnce()
    expect(f.deliver).not.toHaveBeenCalled()
    f.approvals.decide({
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: 'approve'
    })
    expect(decided).toHaveBeenCalledOnce()
  } finally {
    unregister()
    f.close()
  }
})

it('refuses a changed gate source before recording or executing an approval', () => {
  const f = ticketApprovalsFixture('operator')
  let changed = false
  const decided = vi.fn()
  const unregister = f.approvals.registerWorkflowApprovalOwner({
    workflowApprovalSource: () => ({
      action: changed ? { ...action, sourceHash: 'b'.repeat(64) } : action,
      title: 'Review work',
      detail: 'Original question',
      projectId: null,
      resource: {}
    }),
    workflowApprovalDecided: decided,
    workflowApprovalReconcile: () => {}
  })
  try {
    const entry = f.approvals.requestWorkflowApproval(action)
    changed = true
    expect(() =>
      f.approvals.decide({
        roomId: entry.roomId,
        attentionId: entry.attentionId,
        decision: 'approve'
      })
    ).toThrow('studio_workflow_approval_source_changed')
    expect(f.approvals.decision(entry.roomId, entry.attentionId)).toBeNull()
    expect(decided).not.toHaveBeenCalled()
  } finally {
    unregister()
    f.close()
  }
})

it('rejects a replay whose persisted request references another original workflow node', () => {
  const f = ticketApprovalsFixture('operator')
  const unregister = f.approvals.registerWorkflowApprovalOwner({
    workflowApprovalSource: () => ({
      action,
      title: 'Review work',
      detail: 'Original question',
      projectId: null,
      resource: {}
    }),
    workflowApprovalDecided: () => {},
    workflowApprovalReconcile: () => {}
  })
  try {
    const entry = f.approvals.requestWorkflowApproval(action)
    const attention = f.repository
      .listAttentionItems(entry.roomId)
      .find((item) => item.id === entry.attentionId)
    if (!attention) {
      throw new Error('missing original attention')
    }
    const original = f.repository.getEventById.bind(f.repository)
    vi.spyOn(f.repository, 'getEventById').mockImplementation((roomId, id) => {
      const event = original(roomId, id)
      return event && id === attention.source.id
        ? { ...event, workflowApprovalAction: { ...action, nodeId: 'different-original-node' } }
        : event
    })
    expect(() => f.approvals.requestWorkflowApproval(action)).toThrow(
      'studio_permission_action_conflict'
    )
  } finally {
    unregister()
    f.close()
  }
})
