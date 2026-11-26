import { StudioExecutionResolutionSchema } from '../../shared/studio-execution-review'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { z } from 'zod'
import { StudioDirectMessageOriginSchema } from '../../shared/studio-direct-message'
import { NativeChatEaselRetrySchema } from '../../shared/native-chat-message-queue'
import { NativeSessionAttachmentsSchema } from '../../shared/native-session-attachments'
import { ArtifactRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
/** Durable queue tables: items keep send order per scope; scopes keep external turn state. */
export const NATIVE_CHAT_QUEUE_SCHEMA = `
      CREATE TABLE IF NOT EXISTS native_chat_queue_items (
        item_id TEXT PRIMARY KEY,
        scope_key TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        status TEXT NOT NULL,
        item_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(scope_key, idempotency_key),
        UNIQUE(scope_key, sequence)
      );
      CREATE INDEX IF NOT EXISTS idx_native_chat_queue_scope_status
        ON native_chat_queue_items(scope_key, status, sequence);
      CREATE INDEX IF NOT EXISTS idx_native_chat_queue_idempotency
        ON native_chat_queue_items(idempotency_key);
      CREATE TABLE IF NOT EXISTS native_chat_queue_scopes (
        scope_key TEXT PRIMARY KEY,
        scope_json TEXT NOT NULL,
        external_state TEXT NOT NULL,
        external_turn_id TEXT,
        updated_at TEXT NOT NULL
      );
`

export const bindingSchema = z
  .object({
    agent: z.string().min(1),
    sessionId: z.string().min(1),
    sourceSessionId: z.string().min(1).optional(),
    managedAgentId: z.string().nullable().optional(),
    agentInstanceId: z.string().nullable().optional(),
    model: z.string().nullable().optional(),
    effort: z.string().nullable().optional(),
    workspaceId: z.string().min(1).optional(),
    cwd: z.string().nullable().optional(),
    transcriptPath: z.string().nullable().optional()
  })
  .strict()

const statusSchema = z.enum([
  'queued',
  'dispatching',
  'submitted',
  'working',
  'completed',
  'interrupted',
  'failed',
  'cancelled',
  'unknown'
])

export const itemSchema = z
  .object({
    id: z.string().min(1),
    idempotencyKey: z.string().min(1),
    hostKey: z.literal('local'),
    binding: bindingSchema,
    text: z.string(),
    origin: StudioDirectMessageOriginSchema.optional(),
    notificationOnly: z.literal(true).optional(),
    notificationContext: z
      .object({ itemIds: z.array(z.string().min(1)), text: z.string() })
      .strict()
      .optional(),
    attachments: NativeSessionAttachmentsSchema.readonly().optional(),
    status: statusSchema,
    preparation: z.literal('compacting').optional(),
    // Legacy quota-hold evidence on items written before 2026-11-17; read and ignored.
    quotaIdentity: z.unknown().optional(),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
    lastProgressAt: z.iso.datetime({ offset: true }).optional(),
    lastProgressKey: z.string().min(1).optional(),
    lastProgressSourceAt: z.number().finite().optional(),
    awaitingApproval: z.boolean().optional(),
    recoveryResolution: StudioExecutionResolutionSchema.optional(),
    turnId: z.string().min(1).optional(),
    finalMessageId: z.string().min(1).optional(),
    artifactRefs: z.array(ArtifactRefSchema).readonly().optional(),
    failureKind: z.enum(['not_sent', 'execution']).optional(),
    retryOfItemId: z.string().min(1).optional(),
    historyRetried: z.literal(true).optional(),
    unknownSince: z.string().datetime({ offset: true }).optional(),
    easelRetry: NativeChatEaselRetrySchema.optional(),
    errorCode: z.string().min(1).optional(),
    errorDetail: z.string().min(1).max(300).optional(),
    cancellationSource: z.enum(['operator', 'workflow', 'unknown']).optional(),
    operatorAdmitted: z.literal(true).optional(),
    operatorSent: z.literal(true).optional(),
    merge: z
      .object({
        intoItemId: z.string().min(1),
        via: z.enum(['inject', 'resume']),
        pending: z.literal(true).optional()
      })
      .strict()
      .optional(),
    steerWaitingFor: z.string().min(1).optional(),
    steerResume: z
      .object({
        itemIds: z.array(z.string().min(1)),
        finished: z.array(z.string()),
        running: z.array(z.string())
      })
      .strict()
      .optional(),
    resumeContext: z
      .object({ itemIds: z.array(z.string().min(1)), before: z.string(), after: z.string() })
      .strict()
      .optional(),
    interruptNotice: z.string().min(1).optional()
  })
  .strict()

export function recoveredQueueItem(item: NativeChatQueueItem, now: string): NativeChatQueueItem {
  return {
    ...item,
    status: 'unknown',
    updatedAt: now,
    errorCode:
      item.errorCode === 'native_chat_cancel_pending'
        ? item.errorCode
        : 'native_chat_queue_restart_unknown'
  }
}

export function parseQueueItemUpdate(
  item: NativeChatQueueItem,
  previous: NativeChatQueueItem | null
) {
  return itemSchema.parse({
    ...item,
    unknownSince:
      item.status === 'unknown'
        ? (item.unknownSince ??
          previous?.unknownSince ??
          (previous?.status === 'unknown' ? previous.updatedAt : item.updatedAt))
        : undefined
  })
}
