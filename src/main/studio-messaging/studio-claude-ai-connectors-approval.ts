import { StudioApprovalRequestSchema } from '../../shared/studio-approval'
import { grantClaudeAiConnectors } from '../../shared/claude-ai-connector-authorization'
import { ROOM_LOCAL_OPERATOR_ID, type RoomV2Event } from '../../shared/room-v2-types'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import type { StudioApprovalQueue } from './studio-approval-queue'
import {
  activeClaudeAiConnectorGrant,
  releaseClaudeAiConnectors
} from './studio-claude-ai-connectors'
import type { z } from 'zod'
type Request = z.infer<typeof StudioApprovalRequestSchema>
export function parseRequest(input: unknown, agentId: string, deps: StudioApprovalDependencies) {
  const request = StudioApprovalRequestSchema.parse(input)
  if (!request.claudeAiConnectors) {
    return request
  }
  if (request.claudeAiConnectors.action === 'release' || !deps.claudeAiConnectorAgent?.(agentId)) {
    throw new Error('studio_claude_ai_connector_request_invalid')
  }
  const ticketId = request.claudeAiConnectors.ticketId
  if (
    ticketId &&
    !['waiting', 'open', 'escalated'].includes(
      deps.claudeAiConnectorTicket?.(ticketId)?.status ?? ''
    )
  ) {
    throw new Error('studio_claude_ai_connector_ticket_unavailable')
  }
  return request
}
export function requestFields(request: Request) {
  return request.claudeAiConnectors
    ? { claudeAiConnectorsRequest: { ...request.claudeAiConnectors, reason: request.detail } }
    : {}
}
export function decisionFields(
  request: RoomV2Event,
  decision: string,
  byAgentId: string | undefined,
  at: string,
  deps: StudioApprovalDependencies
) {
  const source = request.claudeAiConnectorsRequest
  if (!source || decision !== 'approve') {
    return {}
  }
  return {
    claudeAiConnectorsGrant: grantClaudeAiConnectors(
      request.actor.id ?? '',
      byAgentId ?? ROOM_LOCAL_OPERATOR_ID,
      source.reason,
      source.ticketId,
      new Date(at),
      deps.claudeAiConnectorTicket?.(source.ticketId ?? '')?.returns
    )
  }
}
export function executeRequest(
  queue: Pick<StudioApprovalQueue, 'request' | 'agentApprovalRoom'>,
  args: unknown,
  caller: { agentId: string; roomId: string | null },
  deps: StudioApprovalDependencies
): { success: true; text: string } {
  const request = StudioApprovalRequestSchema.parse(args)
  if (request.claudeAiConnectors?.action === 'release') {
    return {
      success: true,
      text: JSON.stringify(
        releaseClaudeAiConnectors(deps.repository, caller.agentId, deps.now?.() ?? new Date())
      )
    }
  }
  const roomId = caller.roomId ?? queue.agentApprovalRoom?.(caller.agentId)
  if (!roomId) {
    throw new Error('studio_approval_room_missing: join a Room first')
  }
  return { success: true, text: JSON.stringify(queue.request(caller.agentId, roomId, args)) }
}

export function currentGrant(deps: StudioApprovalDependencies, agentId: string) {
  const read = deps.repository.latestClaudeAiConnectorGrant
  if (!read) {
    throw new Error('studio_claude_ai_connector_owner_unavailable')
  }
  return activeClaudeAiConnectorGrant(
    { latestClaudeAiConnectorGrant: (id) => read.call(deps.repository, id) },
    { get: (id) => deps.claudeAiConnectorTicket?.(id) ?? null },
    agentId,
    (deps.now?.() ?? new Date()).getTime()
  )
}

export function matchesRequestPayload(existing: RoomV2Event, request: Request) {
  return (
    JSON.stringify(existing.knowledgeApproval) === JSON.stringify(request.knowledge) &&
    JSON.stringify(existing.claudeAiConnectorsRequest) ===
      JSON.stringify(requestFields(request).claudeAiConnectorsRequest)
  )
}
