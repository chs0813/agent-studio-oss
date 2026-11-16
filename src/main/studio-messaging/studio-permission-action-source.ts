import { createHash } from 'node:crypto'
import { z } from 'zod'
import { StudioPermissionActionSchema } from '../../shared/studio-permission-action'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { StudioPermissionId } from '../../shared/studio-role-permissions'
import { studioPermissionPolicyKey, type StudioPermissionSnapshot } from './studio-tool-permissions'
import { canonicalPermissionArguments } from './studio-permission-request-origin'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioPermissionAction } from '../../shared/studio-permission-action'
import { studioWorkflowRunner } from '../studio-workflows/studio-workflow-runner'

export type StudioNativeActionSource = {
  agentId: string
  projectId: string | null
  snapshot: StudioPermissionSnapshot
  request: NativeSessionToolRequest
  requiredPermissionIds?: StudioPermissionId[]
  approvalLegacyMode?: 'auto' | 'operator'
  approvalOperatorOnly?: boolean
}
const hash = (text: string) => createHash('sha256').update(text).digest('hex')

/** Admission freezes original arguments once; the live owner retains this same snapshot. */
export function nativePermissionActionSource(input: StudioNativeActionSource) {
  const parsed = z.json().safeParse(input.request.arguments)
  if (!parsed.success) {
    throw new Error('studio_permission_arguments_invalid')
  }
  const serialized = JSON.stringify(canonicalPermissionArguments(parsed.data))
  if (Buffer.byteLength(serialized) > 128_000) {
    throw new Error('studio_permission_arguments_too_large')
  }
  const request = input.request
  const action = StudioPermissionActionSchema.parse({
    schemaVersion: 1,
    validity: 'native_turn',
    actionId: `permission-action-${hash(
      JSON.stringify([
        input.agentId,
        request.binding.agent,
        request.binding.sessionId,
        request.turnId,
        request.callId,
        request.tool
      ])
    )}`,
    agentId: input.agentId,
    system: request.binding.agent,
    sessionId: request.binding.sessionId,
    turnId: request.turnId,
    callId: request.callId,
    ...(request.requestOrigin ? { requestOrigin: request.requestOrigin } : {}),
    permissionId: request.tool,
    ...(input.approvalLegacyMode ? { approvalLegacyMode: input.approvalLegacyMode } : {}),
    ...(input.approvalOperatorOnly ? { approvalOperatorOnly: true as const } : {}),
    requiredPermissionIds: input.requiredPermissionIds ?? [request.tool],
    projectId: input.projectId,
    argumentsHash: hash(serialized),
    policyKey: studioPermissionPolicyKey(input.snapshot),
    policyRevision: input.snapshot.directoryRevision
  })
  return { action, serialized }
}

const resourceId = z
  .object({ ticketId: z.string().optional(), automationId: z.string().optional() })
  .loose()
/** Read original resources only after Queue authorizes the reader; never store another report. */
export function nativeActionOriginalResource(
  action: StudioPermissionAction,
  args: unknown,
  tickets: ((id: string) => StudioTicket | null) | undefined
) {
  if (
    action.permissionId !== 'studio_review_ticket' &&
    action.permissionId !== 'studio_run_workflow'
  ) {
    return undefined
  }
  const input = resourceId.parse(args)
  if (action.permissionId === 'studio_review_ticket') {
    const ticket = input.ticketId ? tickets?.(input.ticketId) : null
    if (
      !ticket ||
      ticket.projectId !== action.projectId ||
      ticket.requester.kind !== 'agent' ||
      ticket.requester.agentId !== action.agentId
    ) {
      throw new Error('studio_ticket_approval_source_unverifiable')
    }
    return {
      ticketId: ticket.ticketId,
      projectId: ticket.projectId,
      status: ticket.status,
      title: ticket.title,
      goal: ticket.goal,
      acceptance: ticket.acceptance,
      report: ticket.report,
      requester: ticket.requester,
      updatedAt: ticket.updatedAt
    }
  }
  if (action.permissionId === 'studio_run_workflow') {
    const runner = studioWorkflowRunner()
    const entry = runner?.list().find((entry) => entry.automationId === input.automationId)
    if (!entry || (runner?.projectFor?.(entry.automationId) ?? null) !== action.projectId) {
      throw new Error('studio_workflow_approval_source_unverifiable')
    }
    return { ...entry, projectId: action.projectId }
  }
  return undefined
}
