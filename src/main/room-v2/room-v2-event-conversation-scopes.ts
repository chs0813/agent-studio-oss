import type { RoomV2AgentCaller } from '../../shared/room-v2-agent-action-types'
import { z } from 'zod'
import { RoomV2ConversationStore } from './room-v2-conversation-store'
import type { RoomV2DomainStore } from './room-v2-domain-store'
import { RoomV2ItemIdSchema } from '../../shared/room-v2-conversation-types'
import {
  completeNativeDelivery,
  failNativeDelivery,
  type RoomNativeCompletion,
  type RoomNativeFailureRecovery
} from './room-v2-native-replies'
import type { RoomV2EventStore } from './room-v2-event-store'
import { RoomV2EventSchema, type RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2ContextPolicy } from './room-v2-context-policy'
import { stable } from './room-v2-native-delivery-records'

/** Freeze an admitted event's context boundary so restart or a newer item cannot retarget it. */
export class RoomV2EventConversationScopes {
  constructor(
    private readonly db: RoomV2Database,
    private readonly policy: RoomV2ContextPolicy
  ) {}

  forEvent(event: RoomV2Event, domain: RoomV2DomainStore, legacy: RoomV2ConversationStore) {
    const scope = this.resolve(event)
    return scope ? this.item(event.roomId, scope, domain) : legacy
  }

  private completionDomain(
    input: RoomNativeCompletion | RoomNativeFailureRecovery,
    domain: RoomV2DomainStore
  ) {
    const row = this.db
      .prepare('SELECT event_json FROM room_events WHERE room_id = ? AND event_id = ?')
      .get(input.binding.roomId, input.delivery.eventId)
    return this.domain(
      row ? RoomV2EventSchema.parse(JSON.parse(String(row.event_json))) : undefined,
      domain
    )
  }

  complete(events: RoomV2EventStore, domain: RoomV2DomainStore, input: RoomNativeCompletion) {
    completeNativeDelivery(this.db, events, this.completionDomain(input, domain), input)
  }

  fail(domain: RoomV2DomainStore, input: RoomNativeFailureRecovery) {
    failNativeDelivery(this.db, this.completionDomain(input, domain), input)
  }

  item(roomId: string, itemId: string, domain: RoomV2DomainStore) {
    const scope = RoomV2ItemIdSchema.parse(itemId)
    const guard = (target: string): void => this.policy.assertItemSessions(target, roomId)
    guard(roomId)
    return new RoomV2ConversationStore(
      this.db,
      domain.forConversationScope(scope),
      scope,
      guard,
      roomId
    )
  }

  domain(event: RoomV2Event | undefined, domain: RoomV2DomainStore) {
    const scope = event && this.resolve(event)
    return scope ? domain.forConversationScope(scope) : domain
  }

  bindingForSession(caller: RoomV2AgentCaller, domain: RoomV2DomainStore) {
    const { roomId, agentId, sessionRef, provider } = caller
    const rows = this.db
      .prepare(`SELECT 'legacy' AS conversation_scope, provider FROM room_conversation_bindings
      WHERE room_id = ? AND agent_id = ? AND json_extract(binding_json, '$.sessionRef') = ?
      UNION ALL SELECT conversation_scope, provider FROM room_item_conversation_bindings
      WHERE room_id = ? AND agent_id = ? AND json_extract(binding_json, '$.sessionRef') = ?`)
      .all(roomId, agentId, sessionRef, roomId, agentId, sessionRef)
      .filter((row) => provider === undefined || row.provider === provider)
    if (rows.length !== 1) {
      return null
    }
    const scope = String(rows[0]!.conversation_scope)
    return scope === 'legacy'
      ? domain.getConversationBinding(roomId, agentId)
      : this.item(roomId, scope, domain).binding(roomId, agentId)
  }

  resolve(event: RoomV2Event): string | null {
    const existing = this.db
      .prepare(
        'SELECT conversation_scope FROM room_event_conversation_scopes WHERE room_id = ? AND event_id = ?'
      )
      .get(event.roomId, event.id)
    if (existing) {
      const scope = String(existing.conversation_scope)
      if (scope !== 'legacy') {
        this.policy.assertItemSessions(event.roomId)
      }
      return scope === 'legacy' ? null : scope
    }
    const policy = this.policy.read(event.roomId)
    if (
      policy?.confidentiality !== 'non_confidential' ||
      !policy.itemSessions ||
      event.createdAt < policy.updatedAt
    ) {
      return null
    }
    let scope: string | null = null
    if (!scope && event.discussionDecision) {
      scope = stable('room-discussion', event.discussionDecision.startId)
    }
    if (!scope && event.sourceRef) {
      const source = event.sourceRef
      if (source.kind === 'ticket' || source.kind === 'workflow') {
        scope = stable(`room-${source.kind}`, source.id)
      } else if (source.kind.startsWith('discussion_')) {
        scope = stable('room-discussion', source.id)
      }
    }
    const parentId = event.replyToMessageId ?? event.causationId
    if (!scope && parentId) {
      const parent = this.db
        .prepare(
          'SELECT conversation_scope FROM room_event_conversation_scopes WHERE room_id = ? AND event_id = ?'
        )
        .get(event.roomId, parentId)
      if (parent) {
        scope = String(parent.conversation_scope)
      }
    }
    if (!scope) {
      const active = this.db
        .prepare(`SELECT item_id FROM room_brief_items WHERE room_id = ?
        AND json_extract(item_json, '$.startedAt') <= ?
        AND (json_extract(item_json, '$.closedAt') IS NULL OR json_extract(item_json, '$.closedAt') > ?)
        ORDER BY rowid DESC LIMIT 1`)
        .get(event.roomId, event.createdAt, event.createdAt)
      if (active) {
        scope = String(active.item_id)
      }
    }
    this.db
      .prepare(
        'INSERT INTO room_event_conversation_scopes(room_id, event_id, conversation_scope) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'
      )
      .run(event.roomId, event.id, scope ?? 'legacy')
    const saved = z
      .object({ conversation_scope: z.string() })
      .parse(
        this.db
          .prepare(
            'SELECT conversation_scope FROM room_event_conversation_scopes WHERE room_id = ? AND event_id = ?'
          )
          .get(event.roomId, event.id)
      )
    return saved.conversation_scope === 'legacy' ? null : saved.conversation_scope
  }
}
