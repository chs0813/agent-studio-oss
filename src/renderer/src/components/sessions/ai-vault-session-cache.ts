import type { AiVaultSession } from '../../../../shared/ai-vault-types'
import type { StudioSession, StudioSessionBinding } from '../../../../shared/studio-session-types'
import type { UnifiedSessionEntry } from './types'

export const AI_VAULT_FULL_RECONCILE_INTERVAL_MS = 5 * 60_000
export const AI_VAULT_DIRECTORY_SYSTEMS = new Set([
  'claude',
  'codex',
  'hermes',
  'openclaw',
  'grok',
  'opencode'
] as const)

export type CachedAiVaultSession = {
  fingerprint: string
  session: StudioSession
  binding: StudioSessionBinding
  resume: UnifiedSessionEntry['resume']
}

export function aiVaultCacheKey(raw: AiVaultSession): string {
  return `${raw.executionHostId}:${raw.agent}:${raw.filePath}:${raw.sessionId}`
}

/** Metadata-only fingerprint: transcript content is owned by the main scanner. */
export function aiVaultFingerprint(raw: AiVaultSession): string {
  return JSON.stringify([
    raw.sessionId,
    raw.filePath,
    raw.title,
    raw.cwd,
    raw.branch,
    raw.model,
    raw.createdAt,
    raw.updatedAt,
    raw.modifiedAt,
    raw.messageCount,
    raw.totalTokens,
    raw.queuedMessageCount,
    raw.subagentTranscriptCount,
    raw.previewMessages.length
  ])
}
