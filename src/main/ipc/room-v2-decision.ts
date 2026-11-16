import { ipcMain } from 'electron'

import {
  RoomV2DecisionMemoApprovalSchema,
  RoomV2ModeratorRequestSchema
} from '../../shared/room-v2-api-types'
import { decideDecisionMemo } from '../room-v2/room-v2-memo-approval'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import { setRoomModerator } from '../room-v2/room-v2-moderator'
import { roomMemberSessionBinding } from '../room-v2/room-v2-member-session'
import { RoomV2MemberRequestSchema } from '../../shared/room-v2-api-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'

/** How a Room decides and who takes part: its moderator, memo approval, and each member's session. */
export function registerRoomV2DecisionHandlers(
  runtime: { repository: RoomV2Repository; tickets?: StudioTicketService | null },
  requireReady: () => unknown
): void {
  ipcMain.handle('roomV2:setModerator', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    const request = RoomV2ModeratorRequestSchema.parse(input)
    setRoomModerator(runtime.repository, request.roomId, request.agentId, new Date())
  })
  ipcMain.handle('roomV2:memberSession', (_event, input: unknown) => {
    requireReady()
    const request = RoomV2MemberRequestSchema.parse(input)
    return roomMemberSessionBinding(runtime.repository, request.roomId, request.agentId)
  })
  ipcMain.handle('roomV2:approveDecisionMemo', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    const request = RoomV2DecisionMemoApprovalSchema.parse(input)
    decideDecisionMemo(runtime.repository, studioApprovalsFor(runtime.repository), request)
  })
}
