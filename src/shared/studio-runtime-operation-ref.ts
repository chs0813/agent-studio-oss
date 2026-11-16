import { z } from 'zod'
import type { StudioPendingActionTarget } from './studio-pending-actions'
const id = z.string().min(1).max(240)
export const StudioRuntimeOperationRefSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('automation'),
      automationId: id,
      runId: id,
      hostId: z.literal('local')
    })
    .strict(),
  z
    .object({
      kind: z.literal('workflow_run'),
      ticketId: id,
      roomId: id.nullable(),
      runId: id,
      nodeId: id.optional()
    })
    .strict(),
  z
    .object({ kind: z.literal('external_writeback'), ticketId: id, roomId: id, attemptId: id })
    .strict()
])
export type StudioRuntimeOperationRef = z.infer<typeof StudioRuntimeOperationRefSchema>
export function studioRuntimeOperationTarget(
  ref: StudioRuntimeOperationRef
): StudioPendingActionTarget {
  return ref.kind === 'external_writeback'
    ? { kind: 'ticket', ticketId: ref.ticketId, roomId: ref.roomId }
    : ref
}
