import {
  resolveStudioRuntimeParameters,
  type StudioRuntimeParameters
} from '../../shared/studio-runtime-parameters'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'

/** Uses the original Room tick and event log; the interval continues from the previous receipt. */
export class StudioApprovalDigest {
  constructor(
    private readonly deps: {
      repository: RoomV2Repository
      parameters: () => StudioRuntimeParameters | undefined
      now?: () => Date
    }
  ) {}

  reconcile(): void {
    const parameters = resolveStudioRuntimeParameters(this.deps.parameters())
    if (!parameters.approvalDigestEnabled) {
      return
    }
    const now = this.deps.now?.() ?? new Date()
    const [hour, minute] = parameters.approvalDigestTime.split(':').map(Number)
    const end = new Date(now)
    end.setHours(hour ?? 21, minute ?? 0, 0, 0)
    if (now.getTime() < end.getTime()) {
      return
    }
    const day = [
      end.getFullYear(),
      String(end.getMonth() + 1).padStart(2, '0'),
      String(end.getDate()).padStart(2, '0')
    ].join('-')
    const events = this.deps.repository.runtimeEvents
    const previous = events.latest('approval', 'studio:approval-digest')?.approvalDigest
    if (previous && Date.parse(previous.endAt) >= end.getTime()) {
      return
    }
    const start = new Date(end)
    start.setDate(start.getDate() - 1)
    const startAt = previous?.endAt ?? start.toISOString()
    const endAt = end.toISOString()
    const report = this.deps.repository.approvalDigestGroups(startAt, endAt)
    events.append({
      kind: 'approval',
      objectId: 'studio:approval-digest',
      state: `digest_ready:${day}`,
      level: 'info',
      at: now.toISOString(),
      approvalDigest: { day, startAt, endAt, ...report }
    })
  }
}
