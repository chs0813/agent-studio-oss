import type { RoomBriefGeneration } from '../../shared/room-v2-brief'
import type { RoomV2Actor } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'

export class RoomV2BriefService {
  constructor(
    private readonly repository: RoomV2Repository,
    private readonly generate: (
      prompt: string,
      beforeSend: () => void
    ) => Promise<RoomBriefGeneration>
  ) {}

  async draft(roomId: string, actor: RoomV2Actor) {
    const store = this.repository.briefs
    const guard = (): void => store.authorize(roomId, actor, true)
    guard()
    const current = store.read(roomId, actor)
    const latest = store.latest(roomId, actor)
    const events = this.repository.listEvents(roomId, {
      afterSequence: latest?.coveredThroughSequence ?? 0,
      limit: 500
    }).events
    const prompt = JSON.stringify({
      brief: current?.summary ?? '',
      openItems: store.pendingReferences(roomId, actor),
      previousDraft: latest?.id !== current?.id ? latest?.summary : undefined,
      events: events.map((event) => ({
        id: event.id,
        sequence: event.sequence,
        source: event.sourceRef,
        body: event.body?.slice(0, 1000)
      }))
    })
    const result = await this.generate(prompt, guard)
    guard()
    return store.draft(
      roomId,
      actor,
      result,
      current?.id ?? null,
      events.at(-1)?.sequence ?? current?.coveredThroughSequence ?? 0
    )
  }
}
