import { randomUUID } from 'node:crypto'
import {
  readWorkflowReviewPreparedRun,
  type WorkflowReviewPreparedRun
} from '../workflow/workflow-review-prepared-run'
import type { NativeWorkflowNodeExecution } from '../workflow-v2/native-workflow-execution-binding-repository'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { resolveNativeWorkflowNodeProvider } from '../workflow-v2/native-workflow-provider-resolution'
import { N8nReviewLaunchSchema } from './n8n-review-launch-types'
import {
  groundN8nReviewWorkspaces,
  type ResolveN8nReviewWorkspace
} from './n8n-review-execution-workspace'
import type { readN8nReviewDispatchTransport } from './n8n-review-dispatch-transport'

export async function prepareN8nReviewLaunch(
  input: WorkflowReviewPreparedRun,
  deps: {
    kernel: CollaborationKernelRepository
    agents: ManagedAgentSource
    adapters: ReadonlyMap<string, NativeSessionAdapter>
    resolveExecutionWorkspace?: ResolveN8nReviewWorkspace
  },
  transport: Awaited<ReturnType<typeof readN8nReviewDispatchTransport>>,
  createdAt: string,
  admittedTargets?: ReadonlyMap<string, NativeWorkflowNodeExecution>
) {
  const runId = input.request.workflowRunId
  const prepared = readWorkflowReviewPreparedRun(input)
  const intent = deps.kernel
    .listWorkflowReviewIntents()
    .find((entry) => entry.workflowRunId === runId)
  const round = deps.kernel.getWorkflowReviewRoundInput(runId)
  if (
    !intent ||
    intent.status !== 'claimed' ||
    !round ||
    intent.workflowId !== input.request.workflowId ||
    intent.correlationId !== input.request.correlationId ||
    intent.definitionVersion !== prepared.version ||
    intent.executionPlanHash !== prepared.planHash
  ) {
    throw new Error('n8n_review_intent_mismatch')
  }
  const definition = prepared.definition
  const targets = definition.nodes.map((node) => {
    if (!node.task) {
      throw new Error('n8n_review_graph_unsupported')
    }
    const role =
      node.task.targetAgentId === intent.executorAgentId
        ? 'executor'
        : node.task.targetAgentId === intent.reviewerAgentId
          ? 'reviewer'
          : null
    if (!role) {
      throw new Error('n8n_review_target_mismatch')
    }
    const resolved = resolveNativeWorkflowNodeProvider(
      { agents: deps.agents, nativeSessionAdapters: deps.adapters },
      // Resolve and admit the source; the launch owner prepares the isolated child before publish.
      {
        ...node.task,
        nativeSessionMode: undefined,
        workspaceId:
          node.task.nativeSessionMode === 'isolated'
            ? (deps.agents
                .getManagedAgentInstances()
                .find((agent) => agent.id === node.task?.targetAgentId)?.workspaceId ??
              node.task.workspaceId)
            : node.task.workspaceId
      },
      admittedTargets?.get(node.id)
    )
    return {
      nodeId: node.id,
      role,
      binding: resolved.providerBinding,
      ...(node.task.nativeSessionMode === 'isolated'
        ? {
            sessionCreation: {
              creationId: randomUUID(),
              state: 'pending' as const,
              sourceBinding: resolved.providerBinding
            }
          }
        : {}),
      authority: resolved.executionAuthority
    }
  })
  const launch = N8nReviewLaunchSchema.parse({
    ...(intent.ticketTask?.mode === 'lead_review' ? { reviewMode: 'lead_review' } : {}),
    workflowRunId: runId,
    intentId: intent.intentId,
    correlationId: input.request.correlationId,
    definitionVersion: prepared.version,
    executionPlanHash: prepared.planHash,
    engineConnectionId: transport.engineId,
    bridge: {
      connectionId: transport.bridge.connectionId,
      url: transport.bridge.bridgeUrl,
      credential: { id: transport.credential.id, name: transport.credential.name }
    },
    webhookPath: `studio-automation-review-${randomUUID()}`,
    definition,
    roundInput: round,
    targets,
    createdAt
  })
  return groundN8nReviewWorkspaces(launch, deps.agents, deps.resolveExecutionWorkspace)
}
