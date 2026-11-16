import { claudeAiConnectorGrantActive } from '../../shared/claude-ai-connector-authorization'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioTicket } from '../../shared/studio-ticket'

export function activeClaudeAiConnectorGrant(
  repository: Pick<RoomV2Repository, 'latestClaudeAiConnectorGrant'>,
  tickets: { get(ticketId: string): Pick<StudioTicket, 'status' | 'returns'> | null },
  agentId: string,
  now = Date.now()
) {
  const grant = repository.latestClaudeAiConnectorGrant(agentId)?.claudeAiConnectorsGrant
  const ticket = grant?.ticketId ? tickets.get(grant.ticketId) : null
  if (
    ticket &&
    grant?.ticketReturnsAtGrant !== undefined &&
    ticket.returns > grant.ticketReturnsAtGrant
  ) {
    return null
  }
  return claudeAiConnectorGrantActive(grant, agentId, ticket?.status ?? null, now) ? grant : null
}

export function releaseClaudeAiConnectors(
  repository: Pick<RoomV2Repository, 'appendEvent'> &
    Partial<Pick<RoomV2Repository, 'latestClaudeAiConnectorGrant'>>,
  agentId: string,
  at = new Date()
) {
  if (!repository.latestClaudeAiConnectorGrant) {
    throw new Error('studio_claude_ai_connector_owner_unavailable')
  }
  const original = repository.latestClaudeAiConnectorGrant(agentId)
  const grant = original?.claudeAiConnectorsGrant
  if (!original || !grant || grant.agentId !== agentId || grant.releasedAt) {
    return { released: false }
  }
  const id = `claude-ai-connector-release:${original.id}`
  repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId: original.roomId,
    type: 'message',
    actor: { kind: 'agent', id: agentId },
    intentHash: id,
    correlationId: original.correlationId,
    causationId: original.id,
    body: 'claude.ai connector authorization released',
    claudeAiConnectorsGrant: { ...grant, releasedAt: at.toISOString() },
    createdAt: at.toISOString()
  })
  return { released: true }
}
