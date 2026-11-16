import { z } from 'zod'

const id = z.string().trim().min(1).max(240)
export const ClaudeAiConnectorRequestSchema = z
  .object({ action: z.enum(['request', 'release']).default('request'), ticketId: id.optional() })
  .strict()
export const ClaudeAiConnectorApprovalSourceSchema = ClaudeAiConnectorRequestSchema.extend({
  reason: z.string().trim().min(1).max(4000)
})
export const ClaudeAiConnectorGrantSchema = z
  .object({
    agentId: id,
    grantedBy: id,
    reason: z.string().trim().min(1).max(4000),
    ticketId: id.optional(),
    grantedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    releasedAt: z.iso.datetime().optional(),
    ticketReturnsAtGrant: z.number().int().nonnegative().optional()
  })
  .strict()
export type ClaudeAiConnectorGrant = z.infer<typeof ClaudeAiConnectorGrantSchema>
/** Room event fields that carry a connector request and the superior's grant. */
export const ClaudeAiConnectorEventFields = {
  claudeAiConnectorsRequest: ClaudeAiConnectorApprovalSourceSchema.optional(),
  claudeAiConnectorsGrant: ClaudeAiConnectorGrantSchema.optional()
}

export function claudeAiConnectorGrantActive(
  grant: ClaudeAiConnectorGrant | null | undefined,
  agentId: string,
  ticketStatus: string | null,
  now = Date.now(),
  releasedAt?: string
): boolean {
  if (!grant || grant.agentId !== agentId || !Number.isFinite(now)) {
    return false
  }
  const grantedAt = Date.parse(grant.grantedAt)
  if (!Number.isFinite(grantedAt) || grantedAt > now) {
    return false
  }
  releasedAt = releasedAt ?? grant.releasedAt
  if (releasedAt && Date.parse(releasedAt) >= grantedAt) {
    return false
  }
  if (grant.ticketId) {
    return ticketStatus !== null && ['waiting', 'open', 'escalated'].includes(ticketStatus)
  }
  return grant.expiresAt !== null && now < Date.parse(grant.expiresAt)
}

export function grantClaudeAiConnectors(
  agentId: string,
  grantedBy: string,
  reason: string,
  ticketId?: string,
  at = new Date(),
  ticketReturnsAtGrant?: number
): ClaudeAiConnectorGrant {
  if (agentId === grantedBy) {
    throw new Error('studio_approval_self_decision_forbidden')
  }
  return ClaudeAiConnectorGrantSchema.parse({
    agentId,
    grantedBy,
    reason,
    ...(ticketId ? { ticketId } : {}),
    ...(ticketId && ticketReturnsAtGrant !== undefined ? { ticketReturnsAtGrant } : {}),
    grantedAt: at.toISOString(),
    expiresAt: ticketId ? null : new Date(at.getTime() + 2 * 3600_000).toISOString()
  })
}
