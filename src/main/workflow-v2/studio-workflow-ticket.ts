import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  StudioWorkflowCreateTicketSchema,
  type StudioWorkflowTicketOrigin
} from '../../shared/agent-studio/studio-workflow-execution'
import {
  StudioTicketSchema,
  TicketSourceSchema,
  type StudioTicket
} from '../../shared/studio-ticket'
import { validateWorkflowInputAgainstSchema } from '../../shared/agent-studio/workflow-variable-contract'
import type { StudioWorkflowDependencies } from './studio-workflow-dependencies'

/** Creates the original WP17 work unit; workspace preparation and department notification stay with its owner. */
export function createStudioWorkflowTicket(
  deps: StudioWorkflowDependencies,
  raw: unknown,
  origin?: StudioWorkflowTicketOrigin
): StudioTicket {
  const input = StudioWorkflowCreateTicketSchema.parse(raw)
  const source = TicketSourceSchema.parse(origin ?? { kind: 'user' })
  if (source.kind !== 'user' && source.kind !== 'automation') {
    throw new Error('studio_workflow_origin_unavailable')
  }
  const published = deps.kernel.getPublishedWorkflowDefinition(input.workflowId, input.version)
  if (!published) {
    throw new Error('studio_workflow_published_definition_missing')
  }
  validateWorkflowInputAgainstSchema(published.definition.inputSchema, input.input)
  const unit = deps
    .organization()
    .organizationUnits.find((entry) => entry.id === input.unitId && entry.kind !== 'group')
  if (!unit) {
    throw new Error('studio_workflow_department_missing')
  }
  const ticketId = `workflow-ticket:${createHash('sha256').update(input.requestId).digest('hex').slice(0, 32)}`
  const projectId = input.projectId ?? unit.projectId ?? null
  if (unit.projectId && unit.projectId !== projectId) {
    throw new Error('studio_workflow_ticket_scope_mismatch')
  }
  const existing = deps.kernel.tickets.get(ticketId)
  if (existing) {
    const execution = existing.execution?.mode === 'workflow' ? existing.execution : null
    if (existing.source.kind !== 'workflow' && !isDeepStrictEqual(existing.source, source)) {
      throw new Error('studio_workflow_ticket_identity_conflict')
    }
    if (
      !isDeepStrictEqual(
        {
          title: existing.title,
          goal: existing.goal,
          acceptance: existing.acceptance,
          unitId: existing.unitId,
          projectId: existing.projectId,
          projectRef: existing.projectRef,
          assignee: existing.assignee,
          feedbackRoutes: existing.feedbackRoutes,
          workflowId: execution?.workflowId,
          version: execution?.definitionVersion,
          input: execution?.input
        },
        {
          title: input.title,
          goal: input.goal,
          acceptance: input.acceptance,
          unitId: input.unitId,
          projectId,
          projectRef: input.projectRef,
          assignee: input.assignee,
          feedbackRoutes: input.feedbackRoutes,
          workflowId: input.workflowId,
          version: input.version,
          input: input.input
        }
      )
    ) {
      throw new Error('studio_workflow_ticket_identity_conflict')
    }
    return existing
  }
  const at = (deps.now?.() ?? new Date()).toISOString()
  return deps.tickets.open(
    StudioTicketSchema.parse({
      schemaVersion: 1,
      ticketId,
      kind: 'work',
      parentTicketId: null,
      title: input.title,
      goal: input.goal,
      acceptance: input.acceptance,
      priority: 'normal',
      department: unit.name,
      unitId: unit.id,
      projectId,
      ...(input.projectRef ? { projectRef: input.projectRef } : {}),
      ...(input.assignee ? { assignee: input.assignee } : {}),
      ...(input.feedbackRoutes ? { feedbackRoutes: input.feedbackRoutes } : {}),
      requester: { kind: 'operator' },
      source,
      status: 'waiting',
      waitingReason: null,
      returns: 0,
      dispatch: null,
      report: null,
      reviewNote: null,
      taskContractIds: [],
      execution: {
        mode: 'workflow',
        workflowId: input.workflowId,
        definitionVersion: input.version,
        ...(input.input === undefined ? {} : { input: input.input })
      },
      createdAt: at,
      updatedAt: at
    })
  )
}
