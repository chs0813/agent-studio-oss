import type { AgentType } from '../../../../shared/native-chat-types'
import { readPendingSendCache, writePendingSendCache } from './native-chat-pending'
import { appendCommandMarkerCache } from './native-chat-command-marker'

export function cancelNativeChatOptimisticSend(args: {
  pendingScope: { paneKey: string; agent: AgentType }
  pendingId: string
  setPending: (value: ReturnType<typeof writePendingSendCache>) => void
}): void {
  const next = readPendingSendCache(args.pendingScope).filter(
    (entry) => entry.id !== args.pendingId
  )
  args.setPending(writePendingSendCache(args.pendingScope, next))
}

export function recordNativeChatSlashCommand(args: {
  commandMarkerScope: { paneKey: string; agent: AgentType; sessionId: string | null }
  command: string
  setCommandMarkers: (value: ReturnType<typeof appendCommandMarkerCache>) => void
}): void {
  args.setCommandMarkers(appendCommandMarkerCache(args.commandMarkerScope, args.command))
}
