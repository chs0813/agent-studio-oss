import { z } from 'zod'
import { WorkflowDefinitionSchema } from '../../shared/agent-studio/workflow-types'
import { WorkflowReviewRoundInputSchema } from '../../shared/agent-studio/workflow-review-round-input'
import { WorkflowReviewN8nIdentitySchema } from '../../shared/agent-studio/workflow-review-n8n-identity'
import { N8nExecutionSummarySchema } from '../../shared/workflow-n8n-engine-types'
import { N8nFrozenNativeBindingSchema } from './n8n-frozen-native-binding'
import { N8nAutomationWebhookPathSchema } from './n8n-automation-trigger'
import { N8nReviewExecutionWorkspaceSchema } from './n8n-review-execution-workspace'

const id = z.string().min(1).max(240)
const time = z.iso.datetime({ offset: true })
export const N8nReviewLaunchSchema = z
  .object({
    workflowRunId: id,
    intentId: id,
    correlationId: id,
    definitionVersion: z.number().int().positive(),
    executionPlanHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    engineConnectionId: id,
    bridge: z
      .object({ connectionId: id, url: z.url(), credential: z.object({ id, name: id }).strict() })
      .strict(),
    webhookPath: N8nAutomationWebhookPathSchema,
    definition: WorkflowDefinitionSchema,
    reviewMode: z.literal('lead_review').optional(),
    roundInput: WorkflowReviewRoundInputSchema,
    targets: z
      .array(
        z
          .object({
            nodeId: id,
            role: z.enum(['executor', 'reviewer']),
            binding: N8nFrozenNativeBindingSchema,
            sessionCreation: z
              .object({
                creationId: id,
                state: z.enum(['pending', 'creating', 'bound', 'ready']),
                sourceBinding: N8nFrozenNativeBindingSchema,
                executionWorkspace: N8nReviewExecutionWorkspaceSchema.optional(),
                setupPending: z.boolean().optional(),
                controls: z
                  .array(z.object({ id, value: z.union([z.string(), z.boolean()]) }).strict())
                  .max(100)
                  .optional()
              })
              .strict()
              .optional(),
            authority: z.object({ executionHostId: id, approvedRoot: z.string().min(1) }).strict()
          })
          .strict()
      )
      .min(1)
      .max(2),
    createdAt: time,
    engineCreationRequestedAt: time.optional(),
    engineWorkflow: z.object({ workflowId: id, versionId: z.string().uuid() }).strict().optional(),
    triggerRequestedAt: time.optional(),
    execution: WorkflowReviewN8nIdentitySchema.optional(),
    engineEvidence: N8nExecutionSummarySchema.optional(),
    observedAt: time.optional(),
    /** Set after restart only when no session, engine workflow or native turn ever existed. */
    interruptedBeforeStartAt: time.optional()
  })
  .strict()
  .superRefine((launch, ctx) => {
    const expectedTargets = launch.reviewMode === 'lead_review' ? 1 : 2
    const execution = launch.execution
    const evidence = launch.engineEvidence
    for (const target of launch.targets) {
      const creation = target.sessionCreation
      const isolated =
        launch.definition.nodes.find((node) => node.id === target.nodeId)?.task
          ?.nativeSessionMode === 'isolated'
      if (isolated !== !!creation) {
        ctx.addIssue({ code: 'custom', message: 'n8n_review_session_creation_missing' })
      }
      if (!creation) {
        continue
      }
      const source = creation.sourceBinding
      const bound = creation.state === 'bound' || creation.state === 'ready'
      if (
        target.binding.agent !== source.agent ||
        target.binding.managedAgentId !== source.managedAgentId ||
        target.binding.cwd !==
          (bound ? (creation.executionWorkspace?.cwd ?? source.cwd) : source.cwd) ||
        (creation.executionWorkspace &&
          (creation.executionWorkspace.workspaceId !==
            launch.definition.nodes.find((node) => node.id === target.nodeId)?.task?.workspaceId ||
            creation.executionWorkspace.executionHostId !== target.authority.executionHostId ||
            creation.executionWorkspace.cwd !== target.authority.approvedRoot)) ||
        (bound
          ? target.binding.sessionId === source.sessionId
          : target.binding.sessionId !== source.sessionId) ||
        (bound &&
          !!target.binding.transcriptPath &&
          target.binding.transcriptPath === source.transcriptPath) ||
        (bound &&
          target.binding.sourceSessionId !== undefined &&
          target.binding.sourceSessionId !== (source.sessionId || source.sourceSessionId)) ||
        (launch.engineWorkflow && creation.state !== 'ready')
      ) {
        ctx.addIssue({ code: 'custom', message: 'n8n_review_session_creation_mismatch' })
      }
    }
    if (
      new Set(launch.targets.map((target) => `${target.binding.agent}:${target.binding.sessionId}`))
        .size !== launch.targets.length
    ) {
      ctx.addIssue({ code: 'custom', message: 'n8n_review_independent_sessions_required' })
    }
    if (
      launch.targets.length !== expectedTargets ||
      launch.definition.nodes.length !== expectedTargets ||
      (launch.reviewMode === 'lead_review' && launch.targets[0]?.role !== 'executor') ||
      new Set(launch.targets.map((target) => target.role)).size !== expectedTargets ||
      new Set(launch.targets.map((target) => target.nodeId)).size !== expectedTargets ||
      launch.targets.some(
        (target) =>
          !launch.definition.nodes.some(
            (node) =>
              node.id === target.nodeId &&
              node.task?.targetAgentId === target.binding.managedAgentId
          )
      )
    ) {
      ctx.addIssue({ code: 'custom', message: 'n8n_review_launch_targets_mismatch' })
    }
    if (
      (launch.triggerRequestedAt && !launch.engineWorkflow) ||
      (execution &&
        (!launch.triggerRequestedAt ||
          execution.engineConnectionId !== launch.engineConnectionId ||
          execution.workflowId !== launch.engineWorkflow?.workflowId ||
          execution.versionId !== launch.engineWorkflow.versionId)) ||
      (evidence &&
        (!execution ||
          evidence.id !== execution.executionId ||
          evidence.workflowId !== execution.workflowId ||
          evidence.workflowVersionId !== execution.versionId))
    ) {
      ctx.addIssue({ code: 'custom', message: 'n8n_review_launch_engine_mismatch' })
    }
  })
export type N8nReviewLaunch = z.infer<typeof N8nReviewLaunchSchema>
