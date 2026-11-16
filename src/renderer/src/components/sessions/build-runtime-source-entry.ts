import type { RuntimeSystem } from '../../../../shared/session-runtime-types'
import { AiVaultSetSessionArchivedParams } from '../../../../shared/rpc-contract/ai-vault-params'
import type { RuntimeSourceEntry } from './session-projection'
import { z } from 'zod'

const nativeArchiveSchema = AiVaultSetSessionArchivedParams.and(
  z.object({ executionHostId: z.literal('local') })
)

export function buildRuntimeSourceEntry(
  item: Record<string, unknown>,
  system: RuntimeSystem,
  fallbackTransport?: string | null
): RuntimeSourceEntry {
  const archive = nativeArchiveSchema.safeParse(item.nativeArchive)
  return {
    ...(archive.success &&
    system === archive.data.agent &&
    archive.data.sessionId === item.session_id
      ? { nativeArchive: archive.data }
      : {}),
    sessionId: (item.session_id as string) ?? '',
    runId: (item.run_id as string | null) ?? null,
    title: (item.title as string | null) ?? null,
    cwd: (item.cwd as string | null) ?? null,
    branch: (item.branch as string | null) ?? null,
    model: (item.model as string | null) ?? null,
    createdAt: (item.created_at as string | null) ?? null,
    modifiedAt: (item.modified_at as string | null) ?? (item.created_at as string | null) ?? null,
    messageCount: (item.message_count as number) ?? 0,
    totalTokens: (item.total_tokens as number) ?? 0,
    status: (item.status as string | null) ?? null,
    system,
    agentId: (item.agent_id as string | null) ?? null,
    transport: (item.transport as string | null) ?? fallbackTransport ?? null,
    processId: (item.process_id as number | null) ?? null,
    processName: (item.process_name as string | null) ?? null,
    processCommand: (item.process_command as string | null) ?? null,
    paneKey: (item.pane_key as string | null) ?? null,
    tabId: (item.tab_id as string | null) ?? null,
    worktreeId: (item.worktree_id as string | null) ?? null
  }
}
