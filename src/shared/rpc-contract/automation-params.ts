import { z } from 'zod'
import { isTuiAgent } from '../tui-agent-config'
import {
  OptionalBoolean,
  OptionalPlainString,
  OptionalPositiveInt,
  OptionalString,
  requiredNumber,
  requiredString
} from './rpc-param-primitives'
import { normalizeExecutionHostId } from '../execution-host'
import { isValidAutomationSchedule } from '../automation-schedule-parsing'
import {
  MAX_AUTOMATION_PRECHECK_TIMEOUT_SECONDS,
  normalizeAutomationPrecheckTimeoutSeconds
} from '../automation-precheck'
import type { TaskProviderIdentity as SharedTaskProviderIdentity } from '../task-source-context'
import { AutomationWorkflowRefSchema } from '../automation-workflow-ref'
import { StudioAutomationActionSchema, StudioAutomationTriggerSchema } from '../studio-automation'

export const TuiAgent = requiredString('Missing provider').refine(isTuiAgent, {
  message: 'Unknown provider'
})

export const AutomationWorkspaceMode = z.enum(['existing', 'new_per_run']).optional()

export const SetupDecision = z.enum(['inherit', 'run', 'skip']).optional()

export const ExecutionHostId = requiredString('Missing host id').transform((value, ctx) => {
  const hostId = normalizeExecutionHostId(value)
  if (!hostId) {
    ctx.addIssue({ code: 'custom', message: 'Invalid host id' })
    return z.NEVER
  }
  return hostId
})

export const AutomationSchedule = requiredString('Missing trigger').refine(
  isValidAutomationSchedule,
  {
    message: 'Invalid automation trigger'
  }
)

export const AutomationPrecheck = z
  .object({
    command: requiredString('Missing precheck command'),
    timeoutSeconds: OptionalPositiveInt.transform((value) =>
      normalizeAutomationPrecheckTimeoutSeconds(value)
    ).refine((value) => value <= MAX_AUTOMATION_PRECHECK_TIMEOUT_SECONDS, {
      message: 'Precheck timeout is too large'
    })
  })
  .nullable()
  .optional()

export const OptionalNullablePlainString = z
  .unknown()
  .transform((value) => (value === null || typeof value === 'string' ? value : undefined))
  .pipe(z.union([z.string(), z.null(), z.undefined()]))
  .optional()

export const TaskProviderIdentity = z
  .custom<SharedTaskProviderIdentity>(
    (value) =>
      value !== null &&
      typeof value === 'object' &&
      'provider' in value &&
      ['github', 'gitlab', 'linear', 'jira'].includes(String(value.provider))
  )
  .optional()
  .nullable()

export const TaskSourceContext = z
  .object({
    kind: z.literal('task-source'),
    provider: z.enum(['github', 'gitlab', 'linear', 'jira']),
    projectId: requiredString('Missing source project id'),
    hostId: ExecutionHostId,
    projectHostSetupId: OptionalNullablePlainString,
    repoId: OptionalNullablePlainString,
    providerIdentity: TaskProviderIdentity,
    accountLabel: OptionalNullablePlainString
  })
  .optional()
  .nullable()

export const WorkspaceRunContext = z
  .object({
    kind: z.literal('workspace-run'),
    projectId: requiredString('Missing run project id'),
    hostId: ExecutionHostId,
    projectHostSetupId: requiredString('Missing project host setup id'),
    repoId: requiredString('Missing repo id'),
    path: requiredString('Missing run path')
  })
  .optional()
  .nullable()

export const SshTargetGeneration = requiredNumber('Missing SSH target generation').refine(
  (value) => Number.isSafeInteger(value) && value >= 1,
  { message: 'Invalid SSH target generation' }
)

export const OwnedSshSelector = z.object({
  kind: z.literal('ssh'),
  targetId: requiredString('Missing SSH target id'),
  targetGeneration: SshTargetGeneration
})

/** Orphan is accepted here, unlike a destination: a record with no executable host is still deletable. */
export const OwnerPreconditionSelector = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('self') }),
  OwnedSshSelector,
  z.object({ kind: z.literal('orphan') })
])

export const DestinationSelector = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('self') }),
  OwnedSshSelector
])

export const ExpectedOwner = z.object({ selector: OwnerPreconditionSelector }).optional()

export const Destination = z.object({ selector: DestinationSelector }).optional()

export const ListScopeSelector = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('self') }),
  z.object({
    kind: z.literal('ssh'),
    targetId: requiredString('Missing SSH target id'),
    expectedTargetGeneration: SshTargetGeneration
  }),
  z.object({ kind: z.literal('orphan') })
])

/** An omitted selector is the legacy request; old clients keep the authority's complete list. */
export const AutomationList = z.object({ selector: ListScopeSelector.optional() })

export const AutomationId = z.object({
  id: requiredString('Missing automation id'),
  expectedOwner: ExpectedOwner
})

export const AutomationRuns = z.object({
  automationId: OptionalString,
  expectedOwner: ExpectedOwner,
  limit: OptionalPositiveInt,
  cursor: OptionalString
})

const ManagedAutomationAgentId = z.string().trim().min(1).max(200)

export const AutomationCreate = z
  .object({
    creationKey: OptionalString,
    name: requiredString('Missing automation name'),
    prompt: requiredString('Missing automation prompt'),
    action: StudioAutomationActionSchema.optional(),
    trigger: StudioAutomationTriggerSchema.optional(),
    workflowRef: AutomationWorkflowRefSchema.nullable().optional(),
    precheck: AutomationPrecheck,
    agentId: TuiAgent.optional(),
    managedAgentId: ManagedAutomationAgentId.optional(),
    runContext: WorkspaceRunContext,
    sourceContext: TaskSourceContext,
    repo: OptionalString,
    workspace: OptionalString,
    workspaceMode: AutomationWorkspaceMode,
    baseBranch: OptionalPlainString,
    setupDecision: SetupDecision,
    reuseSession: OptionalBoolean,
    timezone: OptionalString,
    rrule: AutomationSchedule,
    dtstart: requiredNumber('Missing trigger start time'),
    enabled: OptionalBoolean,
    missedRunGraceMinutes: OptionalPositiveInt,
    destination: Destination
  })
  .superRefine((input, context) => {
    if (input.action && input.action.type !== 'prompt_agent') {
      if (input.workflowRef || input.managedAgentId || input.agentId || input.precheck) {
        context.addIssue({
          code: 'custom',
          path: ['action'],
          message:
            'Business actions use the original ticket/workflow owner, without a direct Agent target or precheck.'
        })
      }
      return
    }
    if (input.workflowRef) {
      if (input.managedAgentId !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['managedAgentId'],
          message: 'Workflow Agent targets belong to the published workflow.'
        })
      }
      return
    }
    if (!input.managedAgentId) {
      context.addIssue({
        code: 'custom',
        path: ['managedAgentId'],
        message: 'Select an Agent from the directory.'
      })
    } else if (input.agentId !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['agentId'],
        message: 'A directory Agent target cannot also select a legacy provider.'
      })
    }
  })

export const AutomationUpdateFields = z.object({
  action: StudioAutomationActionSchema.optional(),
  trigger: StudioAutomationTriggerSchema.optional(),
  name: OptionalString,
  prompt: OptionalString,
  workflowRef: AutomationWorkflowRefSchema.nullable().optional(),
  precheck: AutomationPrecheck,
  agentId: TuiAgent.optional(),
  managedAgentId: ManagedAutomationAgentId.nullable().optional(),
  runContext: WorkspaceRunContext,
  sourceContext: TaskSourceContext,
  repo: OptionalString,
  workspace: OptionalString,
  workspaceMode: AutomationWorkspaceMode,
  // Why: update patches distinguish omitted from null so callers can clear a saved base branch.
  baseBranch: OptionalNullablePlainString,
  setupDecision: SetupDecision,
  reuseSession: OptionalBoolean,
  timezone: OptionalString,
  rrule: AutomationSchedule.optional(),
  dtstart: requiredNumber('Missing trigger start time').optional(),
  enabled: OptionalBoolean,
  missedRunGraceMinutes: OptionalPositiveInt
})

export const AutomationUpdate = z.object({
  id: requiredString('Missing automation id'),
  updates: AutomationUpdateFields,
  expectedOwner: ExpectedOwner,
  destination: Destination
})
