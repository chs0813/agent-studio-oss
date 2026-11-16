import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'

/** Use the existing feedback clock for both migrated historical tasks and original tickets. */
export function studioTicketFeedbackClock(
  room: () => RoomV2Runtime | null,
  reviews: {
    reconcileFeedback(): Promise<void>
    hasPendingFeedback(): boolean
  }
) {
  return {
    reconcile: async () => {
      await reviews.reconcileFeedback()
      room()?.tickets?.feedback?.reconcile()
    },
    hasPending: () =>
      reviews.hasPendingFeedback() || (room()?.tickets?.feedback?.hasPendingFeedback() ?? false)
  }
}
