import { useCallback } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/lib/web-client-location'
import type { UnifiedSessionEntry } from './types'
import type { AgentInstanceEntry } from './agent-instance-projection'
import { agentRowArchiveKey } from './agent-instance-visibility'
import {
  agentSessionArchiveKey,
  agentSessionNativeArchive,
  isAgentSessionArchived
} from './agent-session-archive'
import {
  setConversationsArchived,
  useConversationArchiveKeys
} from '../list-archive/use-conversation-archive'

/**
 * Carries a Studio archive into each session's own system where that system has one (Codex,
 * Hermes, OpenClaw, WorkBuddy). A live session is left alone, and so is a system without an
 * archive of its own; Studio's archive still hides it.
 */
export async function syncNativeArchive(
  sessions: readonly UnifiedSessionEntry[],
  archived: boolean
): Promise<number> {
  if (isWebClientLocation()) {
    return 0
  }
  let failures = 0
  for (const session of sessions) {
    const source = agentSessionNativeArchive(session)
    if (!source || session.running || source.archived === archived) {
      continue
    }
    try {
      await window.api.aiVault.setSessionArchived({ ...source, archived })
    } catch {
      failures += 1
    }
  }
  return failures
}

export function useAgentSessionArchive(onNativeChanged: () => Promise<unknown>): {
  archivedSessionIds: ReadonlySet<string>
  toggleArchivedSession: (session: UnifiedSessionEntry) => void
  /** Archive a whole Agent row, or restore it together with every session archived under it. */
  setAgentArchived: (agent: AgentInstanceEntry, archived: boolean) => void
} {
  const archivedSessionIds = useConversationArchiveKeys()
  const apply = useCallback(
    async (keys: string[], sessions: readonly UnifiedSessionEntry[], archived: boolean) => {
      try {
        await setConversationsArchived(keys, archived)
        const failures = await syncNativeArchive(sessions, archived)
        if (failures > 0) {
          toast.error(
            translate(
              'agentStudio.listArchive.nativeSyncFailed',
              '{{count}} 个会话未能同步到原系统，Studio 内已生效',
              { count: failures }
            )
          )
        }
        if (sessions.some((session) => agentSessionNativeArchive(session))) {
          await onNativeChanged()
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
      }
    },
    [onNativeChanged]
  )
  const toggleArchivedSession = useCallback(
    (session: UnifiedSessionEntry) => {
      const archived = !isAgentSessionArchived(session, archivedSessionIds)
      void apply([agentSessionArchiveKey(session)], [session], archived)
    },
    [apply, archivedSessionIds]
  )
  const setAgentArchived = useCallback(
    (agent: AgentInstanceEntry, archived: boolean) => {
      const keys = archived
        ? [agentRowArchiveKey(agent)]
        : [agentRowArchiveKey(agent), ...agent.sessions.map(agentSessionArchiveKey)]
      void apply(keys, agent.sessions, archived)
    },
    [apply]
  )
  return { archivedSessionIds, toggleArchivedSession, setAgentArchived }
}
