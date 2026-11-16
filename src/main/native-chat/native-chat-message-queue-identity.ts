import { createHash } from 'node:crypto'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAttachment } from '../../shared/native-session-attachments'
import {
  isCodexActiveWriterError,
  isCodexArchivedThreadError
} from '../native-session/codex-app-server-errors'

export type NativeChatQueueEnqueueInput = NativeChatQueueScope & {
  idempotencyKey: string
  text: string
  attachments?: readonly NativeSessionAttachment[]
  /** Main review transport hashes exact prompt bytes; ordinary chat keeps its existing normalization. */
  preserveText?: boolean
  origin?: NativeChatQueueItem['origin']
  notificationOnly?: true
}

export function nativeChatQueueSubmissionText(input: NativeChatQueueEnqueueInput): string {
  return input.preserveText ? input.text : input.text.trim()
}

export function normalizeNativeChatQueueScope(scope: NativeChatQueueScope): NativeChatQueueScope {
  return {
    hostKey: 'local',
    binding: {
      ...scope.binding,
      agent: scope.binding.agent.trim(),
      sessionId: scope.binding.sessionId.trim(),
      ...(scope.binding.agentInstanceId
        ? { agentInstanceId: scope.binding.agentInstanceId.trim() }
        : {})
    }
  }
}

export function nativeChatQueueItemId(scopeKey: string, idempotencyKey: string): string {
  return `native-chat-queue-${createHash('sha256')
    .update(`${scopeKey}\u0000${idempotencyKey}`)
    .digest('hex')}`
}

export function isSameNativeChatQueueSubmission(
  existing: NativeChatQueueItem,
  input: NativeChatQueueEnqueueInput
): boolean {
  return (
    existing.text === nativeChatQueueSubmissionText(input) &&
    JSON.stringify(existing.origin) === JSON.stringify(input.origin) &&
    JSON.stringify(existing.binding) ===
      JSON.stringify(normalizeNativeChatQueueScope(input).binding) &&
    JSON.stringify(existing.attachments ?? []) === JSON.stringify(input.attachments ?? [])
  )
}

// Provider throttling (HTTP 429 / RESOURCE_EXHAUSTED) gets its own code so leads stop
// misreading it as a network timeout; Claude quota holds keep their own quota_exhausted path.
const PROVIDER_RATE_LIMIT = /\b429\b|rate[ _-]?limit|resource[ _]exhausted|too many requests/i
// Model-side capacity (xAI "at capacity" / overloaded). A bare HTTP 500 must not match.
const PROVIDER_CAPACITY_EXHAUSTED = /at capacity|over ?capacity|\boverloaded\b/i

export function nativeChatQueueErrorCode(error: unknown): string {
  if (isCodexActiveWriterError(error)) {
    return 'codex_session_active_writer'
  }
  if (isCodexArchivedThreadError(error)) {
    return 'codex_session_archived'
  }
  if (error instanceof Error && PROVIDER_RATE_LIMIT.test(error.message)) {
    return 'provider_rate_limited'
  }
  if (error instanceof Error && PROVIDER_CAPACITY_EXHAUSTED.test(error.message)) {
    return 'provider_capacity_exhausted'
  }
  return error instanceof Error && /^[a-z0-9_]+$/i.test(error.message)
    ? error.message
    : 'native_chat_queue_dispatch_failed'
}
