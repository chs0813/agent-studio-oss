/**
 * StudioSession and native-binding schema/type parity, exercised by shared contract tests.
 * Runtime adoption must use the current session owner's validation boundary.
 */
import { z } from 'zod'
import type { AiVaultAgent } from './ai-vault-types'
import type { ExecutionHostId } from './execution-host'
import type {
  NativeSessionRef,
  RuntimeRef,
  StudioSession,
  StudioSessionBinding
} from './studio-session-types'

// ─── Binding sub-schemas ──────────────────────────────────────────────────────

export const nativeSessionRefSchema: z.ZodType<NativeSessionRef> = z.discriminatedUnion('key', [
  z.object({ key: z.literal('session_id'), value: z.string().min(1).max(512) }),
  z.object({ key: z.literal('conversation_id'), value: z.string().min(1).max(512) }),
  z.object({ key: z.literal('file_path'), value: z.string().min(1) })
])

export const runtimeRefSchema: z.ZodType<RuntimeRef> = z.object({
  worktreeId: z.string().min(1),
  paneKey: z.string().min(1).optional(),
  tabId: z.string().min(1).optional()
})

// ─── Session schema ───────────────────────────────────────────────────────────

/** Schema for persisting a StudioSession (business-persistence object).
 *  Used at the store hydration boundary and DB adapter. */
export const studioSessionSchema: z.ZodType<StudioSession> = z.object({
  id: z.string().min(1),
  sourceSystem: z.enum(['studio', 'orca', 'external']),
  agent: z.string() as z.ZodType<AiVaultAgent>,
  lifecycle: z.enum([
    'active',
    'sleeping',
    'ended',
    'promoted',
    'demoted',
    'archived',
    'cancelled',
    'recovery_required'
  ]),
  mode: z.enum(['persistent', 'running', 'task_ephemeral', 'external_discovered', 'archived']),
  retentionTier: z.enum(['session', 'short', 'medium', 'long', 'forever']),
  provenance: z.enum([
    'studio_launch',
    'studio_resume',
    'external_scan',
    'promoted',
    'forked',
    'ingested'
  ]),
  lastInteractionAt: z.string().datetime().nullable(),
  recoverabilitySignal: z
    .object({ kind: z.literal('provider_session'), hasConversationTurns: z.boolean() })
    .or(z.object({ kind: z.literal('queued_message'), count: z.number().int().nonnegative() }))
    .or(z.object({ kind: z.literal('subagent_transcript'), count: z.number().int().nonnegative() }))
    .or(z.object({ kind: z.literal('none') }))
    .nullable(),
  createdAt: z.string().datetime().nullable(),
  updatedAt: z.string().datetime(),
  isConfirmed: z.boolean(),
  title: z.string().nullable(),
  cwd: z.string().nullable(),
  branch: z.string().nullable(),
  model: z.string().nullable().optional(),
  executionHostId: z.string() as z.ZodType<ExecutionHostId>
})

// ─── Binding schema ──────────────────────────────────────────────────────────

export const studioSessionBindingSchema: z.ZodType<StudioSessionBinding> = z.object({
  bindingId: z.string().min(1),
  managedAgentId: z.string().min(1).max(256).optional(),
  nativeSessionRef: nativeSessionRefSchema,
  runtimeRef: runtimeRefSchema.nullable(),
  isStudioOwned: z.boolean()
})

// ─── Parsed result ───────────────────────────────────────────────────────────

export type ParsedStudioSession = { ok: true; value: StudioSession } | { ok: false; error: string }

/** Validate raw JSON as a StudioSession. */
export function parseStudioSession(raw: unknown): ParsedStudioSession {
  const result = studioSessionSchema.safeParse(raw)
  if (result.success) {
    return { ok: true, value: result.data }
  }
  const firstIssue = result.error.issues[0]
  const path = firstIssue?.path.join('.') ?? '<root>'
  return { ok: false, error: `${path}: ${firstIssue?.message ?? 'invalid session'}` }
}
