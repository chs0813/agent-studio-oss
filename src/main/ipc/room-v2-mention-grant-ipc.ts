import { z } from 'zod'
import { ipcMain } from 'electron'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import {
  decideMentionGrantRequest,
  mentionRouterFor
} from '../room-v2/room-v2-mention-grant-requests'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { StudioApprovalListSchema } from '../../shared/studio-approval'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import { closeStudioApprovalReview } from '../studio-messaging/studio-approval-review-close'

/** The operator approves or dismisses a member's @ that arrived without a Room grant. */
export function registerMentionGrantIpc(
  runtime: Pick<RoomV2Runtime, 'repository' | 'issueOperatorGrant'> &
    Partial<Pick<RoomV2Runtime, 'tickets'>>,
  requireReady: () => unknown
): void {
  const approvals = () => studioApprovalsFor(runtime.repository)
  // The operator's approval queue: spending, publishing and irreversible actions Agents asked for.
  ipcMain.handle('studioApprovals:claudeAiConnectorGrant', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    const { agentId } = z
      .object({ agentId: z.string().trim().min(1).max(240) })
      .strict()
      .parse(input)
    return approvals().currentClaudeAiConnectorGrant(agentId)
  })
  ipcMain.handle('studioApprovals:list', (_event, input: unknown) => {
    requireReady()
    StudioApprovalListSchema.parse(input ?? {})
    return approvals().list()
  })
  ipcMain.handle('studioApprovals:decide', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    return approvals().decide(input)
  })
  ipcMain.handle('studioApprovals:closeReview', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    return closeStudioApprovalReview(runtime.repository, input)
  })
  ipcMain.handle('roomV2:decideMentionGrant', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    const route = mentionRouterFor(runtime.repository)
    if (!route) {
      throw new Error('room_mention_routing_unavailable')
    }
    return decideMentionGrantRequest(
      {
        repository: runtime.repository,
        issueGrant: (request) => runtime.issueOperatorGrant(request),
        route,
        now: () => new Date()
      },
      input
    )
  })
}
