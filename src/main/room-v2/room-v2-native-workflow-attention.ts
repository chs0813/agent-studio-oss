import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2WorkflowBoundary } from './room-v2-runtime-options'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { RoomV2AttentionItem, RoomV2Member } from '../../shared/room-v2-types'

/**
 * Which agents a room is made of — the only link a workflow run has to a room.
 *
 * Why the link is agent overlap and not a stored foreign key: a run names its agents in its
 * definition, and a room names its agents in its membership. Both facts already exist, so a
 * run-to-room mapping can be *derived* rather than persisted — and a derived mapping cannot go
 * stale the way a copied one does.
 */
export type RoomV2WorkflowAttentionScope = Readonly<{
  roomId: string
  memberAgentIds: readonly string[]
}>

/** Attention items a native run projects into one room, for one call of this function. */
export function projectNativeWorkflowAttention(input: {
  runs: readonly WorkflowRunRecord[]
  scopes: readonly RoomV2WorkflowAttentionScope[]
}): RoomV2AttentionItem[] {
  const projected: RoomV2AttentionItem[] = []
  for (const run of input.runs) {
    // Why the waiting node is found rather than the run status: `overallStatus` ranks `blocked`
    // above `waiting_approval`, so a run with a parked gate *and* a blocked sibling reports
    // `blocked` while its gate is still the thing a human has to act on.
    const waiting = run.nodes.find(
      (node) => node.kind === 'approval' && node.status === 'waiting_approval'
    )
    if (!waiting) {
      continue
    }
    const agentIds = workflowAgentIds(run)
    if (agentIds.size === 0) {
      continue
    }
    for (const scope of input.scopes) {
      if (!scope.memberAgentIds.some((agentId) => agentIds.has(agentId))) {
        continue
      }
      projected.push({
        schemaVersion: 2,
        // Why the id is derived and not random: this projection is recomputed on every read, so a
        // random id would make the same parked gate look like a new item each time and churn the
        // panel. Deriving it makes a re-projection indistinguishable from the first one.
        id: `attention-workflow-${run.workflowRunId}`,
        roomId: scope.roomId,
        // Why the run id is the source and not the node's task id: the decision that unblocks it
        // is taken per run (`resolveApproval`), so the id a human acts on has to be the run's.
        source: { kind: 'workflow', id: run.workflowRunId },
        category: 'approval_required',
        status: 'open',
        createdAt: run.updatedAt,
        updatedAt: run.updatedAt
      })
    }
  }
  return projected
}

/** Every agent a run can dispatch to, taken from the definition it was built from. */
function workflowAgentIds(run: WorkflowRunRecord): ReadonlySet<string> {
  const agentIds = new Set<string>()
  for (const node of run.definition.nodes) {
    if (node.kind === 'task' && node.task) {
      agentIds.add(node.task.targetAgentId)
    }
  }
  return agentIds
}

/** Only current members' runs belong to this Room's decision surface. */
export function projectRoomWorkflowAttention(
  roomId: string,
  members: readonly RoomV2Member[],
  runs: readonly WorkflowRunRecord[]
): RoomV2AttentionItem[] {
  return projectNativeWorkflowAttention({
    runs,
    scopes: [
      {
        roomId,
        memberAgentIds: members
          .filter((member) => member.status === 'active')
          .map((member) => member.agentId)
      }
    ]
  })
}

export function readRoomWorkflowAttention(
  roomId: string,
  repository: Pick<RoomV2Repository, 'listMembers'> | null,
  workflow: RoomV2WorkflowBoundary | null
): RoomV2AttentionItem[] {
  return projectRoomWorkflowAttention(
    roomId,
    repository?.listMembers(roomId) ?? [],
    workflow?.listWorkflowRuns() ?? []
  )
}
