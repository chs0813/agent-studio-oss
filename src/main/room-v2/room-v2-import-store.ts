import type {
  RoomV2Delivery,
  RoomV2EventDraft,
  RoomV2ImportReceipt,
  RoomV2,
  RoomV2Member
} from '../../shared/room-v2-types'
import { RoomV2DeliverySchema } from '../../shared/room-v2-types'
import type { RoomV2CoreStore } from './room-v2-core-store'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2DomainStore } from './room-v2-domain-store'
import type { RoomV2EventStore } from './room-v2-event-store'
import type { JsonRow } from './room-v2-record-utils'

export type LegacyImportPlan = Readonly<{
  sourceHash: string
  importedAt: string
  rooms: readonly RoomV2[]
  members: readonly RoomV2Member[]
  events: readonly RoomV2EventDraft[]
  deliveriesByEventId: ReadonlyMap<string, readonly Omit<RoomV2Delivery, 'roomId'>[]>
}>

export class RoomV2ImportStore {
  constructor(
    private readonly db: RoomV2Database,
    private readonly core: RoomV2CoreStore,
    private readonly events: RoomV2EventStore,
    private readonly domain: RoomV2DomainStore
  ) {}

  getLatestReceipt(): RoomV2ImportReceipt | null {
    const row = this.db
      .prepare(
        'SELECT receipt_json AS value_json FROM room_legacy_imports ORDER BY rowid DESC LIMIT 1'
      )
      .get() as JsonRow | undefined
    return row ? (JSON.parse(row.value_json) as RoomV2ImportReceipt) : null
  }

  importLegacy(plan: LegacyImportPlan): RoomV2ImportReceipt {
    const previous = this.db
      .prepare('SELECT receipt_json AS value_json FROM room_legacy_imports WHERE source_hash = ?')
      .get(plan.sourceHash) as JsonRow | undefined
    if (previous) {
      return { ...(JSON.parse(previous.value_json) as RoomV2ImportReceipt), replayed: true }
    }

    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const room of plan.rooms) {
        this.core.insertImportedRoom(room)
      }
      for (const member of plan.members) {
        this.core.insertImportedMember(member)
      }
      const eventResults = this.events.appendWithoutTransaction(plan.events)
      let deliveryCount = 0
      for (const { event } of eventResults) {
        for (const draft of plan.deliveriesByEventId.get(event.id) ?? []) {
          this.domain.insertDelivery(RoomV2DeliverySchema.parse({ ...draft, roomId: event.roomId }))
          deliveryCount += 1
        }
      }
      const receipt: RoomV2ImportReceipt = {
        schemaVersion: 1,
        sourceHash: plan.sourceHash,
        replayed: false,
        roomCount: plan.rooms.length,
        memberCount: plan.members.length,
        eventCount: plan.events.length,
        deliveryCount,
        importedAt: plan.importedAt
      }
      this.db
        .prepare(
          'INSERT INTO room_legacy_imports(source_hash, receipt_json, imported_at) VALUES (?, ?, ?)'
        )
        .run(plan.sourceHash, JSON.stringify(receipt), plan.importedAt)
      this.db.exec('COMMIT')
      return receipt
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
