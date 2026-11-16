import { fileUriToFilesystemPath } from '../../../../shared/file-uri-path'
import { isPathInsideOrEqual } from '../../../../shared/cross-platform-path'
import {
  taskBusScopeId,
  type TaskBusReadModel
} from '../../../../shared/agent-studio/task-bus-types'
import type {
  ArtifactRef,
  ResultRef
} from '../../../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowNodeRun } from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

export type WorkflowEvidenceAvailability =
  | 'available'
  | 'missing_agent'
  | 'identity_mismatch'
  | 'scope_mismatch'
  | 'not_consumed'
  | 'unsupported'
  | 'outside_workspace'

export type WorkflowResultEvidence = Readonly<{
  reference: ResultRef
  availability: WorkflowEvidenceAvailability
}>

export type WorkflowArtifactEvidence = Readonly<{
  reference: ArtifactRef
  availability: WorkflowEvidenceAvailability
  localPath?: string
}>

export type WorkflowRunEvidence = Readonly<{
  agent: ManagedAgentInstance | null
  agentAvailability: 'available' | 'missing_agent' | 'identity_mismatch'
  executionSession: Readonly<{
    provider: ManagedAgentInstance['system']
    sessionId: string
    nativeSessionRef: string
  }> | null
  workspaceId: string
  results: WorkflowResultEvidence[]
  artifacts: WorkflowArtifactEvidence[]
}>

function sameReference(left: { refId: string } | undefined, right: { refId: string }): boolean {
  return Boolean(
    left && left.refId === right.refId && JSON.stringify(left) === JSON.stringify(right)
  )
}

function consumedByNode(
  references: readonly { refId: string }[] | undefined,
  reference: { refId: string }
): boolean {
  return sameReference(
    references?.find((candidate) => candidate.refId === reference.refId),
    reference
  )
}

function resolveAgent(
  receipt: TaskBusReadModel,
  agents: readonly ManagedAgentInstance[]
): Pick<WorkflowRunEvidence, 'agent' | 'agentAvailability'> {
  const agent = agents.find((candidate) => candidate.id === receipt.targetAgentId) ?? null
  if (!agent) {
    return { agent: null, agentAvailability: 'missing_agent' }
  }
  if (agent.workspaceId !== receipt.workspaceId) {
    return { agent, agentAvailability: 'identity_mismatch' }
  }
  return { agent, agentAvailability: 'available' }
}

function resultAvailability(input: {
  reference: ResultRef
  node: WorkflowNodeRun
  receipt: TaskBusReadModel
  agent: ManagedAgentInstance | null
  agentAvailability: WorkflowRunEvidence['agentAvailability']
}): WorkflowEvidenceAvailability {
  const { reference, node, receipt, agent, agentAvailability } = input
  if (!consumedByNode(node.resultRefs, reference)) {
    return 'not_consumed'
  }
  const expectedScope = receipt.referenceScopeId ?? taskBusScopeId(receipt.taskId, receipt.runId)
  if (reference.scope.kind !== 'task' || reference.scope.id !== expectedScope) {
    return 'scope_mismatch'
  }
  if (!agent || agentAvailability !== 'available') {
    return agentAvailability
  }
  if (reference.kind !== 'provider_message') {
    return 'unsupported'
  }
  if (
    reference.ownerAgentId !== agent.id ||
    reference.provider !== agent.system ||
    reference.sessionId !== agent.providerSession?.id
  ) {
    return 'identity_mismatch'
  }
  return 'available'
}

function artifactEvidence(input: {
  reference: ArtifactRef
  node: WorkflowNodeRun
  receipt: TaskBusReadModel
  agent: ManagedAgentInstance | null
  agentAvailability: WorkflowRunEvidence['agentAvailability']
}): WorkflowArtifactEvidence {
  const { reference, node, receipt, agent, agentAvailability } = input
  if (!consumedByNode(node.artifactRefs, reference)) {
    return { reference, availability: 'not_consumed' }
  }
  const expectedScope = receipt.referenceScopeId ?? taskBusScopeId(receipt.taskId, receipt.runId)
  if (reference.scope.kind !== 'task' || reference.scope.id !== expectedScope) {
    return { reference, availability: 'scope_mismatch' }
  }
  if (!agent || agentAvailability !== 'available') {
    return { reference, availability: agentAvailability }
  }
  if (reference.kind !== 'studio_file' || !reference.sha256 || !agent.workspacePath) {
    return { reference, availability: 'unsupported' }
  }
  let url: URL
  try {
    url = new URL(reference.uri)
  } catch {
    return { reference, availability: 'unsupported' }
  }
  const localPath = fileUriToFilesystemPath(url)
  if (!localPath) {
    return { reference, availability: 'unsupported' }
  }
  if (!isPathInsideOrEqual(agent.workspacePath, localPath)) {
    return { reference, availability: 'outside_workspace' }
  }
  return { reference, availability: 'available', localPath }
}

export function resolveWorkflowRunEvidence(input: {
  node: WorkflowNodeRun
  receipt: TaskBusReadModel
  agents: readonly ManagedAgentInstance[]
}): WorkflowRunEvidence {
  const { node, receipt, agents } = input
  const resolvedAgent = resolveAgent(receipt, agents)
  const results = (receipt.resultRefs ?? []).map((reference) => ({
    reference,
    availability: resultAvailability({
      reference,
      node,
      receipt,
      agent: resolvedAgent.agent,
      agentAvailability: resolvedAgent.agentAvailability
    })
  }))
  const sessionResult = results.find(
    (entry) => entry.availability === 'available' && entry.reference.kind === 'provider_message'
  )
  const executionSession =
    receipt.execution?.transport === 'native_session' &&
    receipt.execution.nativeSessionRef &&
    sessionResult?.reference.kind === 'provider_message'
      ? {
          provider: sessionResult.reference.provider as ManagedAgentInstance['system'],
          sessionId: sessionResult.reference.sessionId,
          nativeSessionRef: receipt.execution.nativeSessionRef
        }
      : null
  return {
    ...resolvedAgent,
    executionSession,
    workspaceId: receipt.workspaceId,
    results,
    artifacts: (receipt.artifactRefs ?? []).map((reference) =>
      artifactEvidence({
        reference,
        node,
        receipt,
        agent: resolvedAgent.agent,
        agentAvailability: resolvedAgent.agentAvailability
      })
    )
  }
}
