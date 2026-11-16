import { useState } from 'react'
import { Archive, ArchiveRestore } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import { agentSessionNativeArchive, isAgentSessionArchived } from './agent-session-archive'
import type { AgentInstanceEntry } from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'

/** Keeps native conversation selection outside the Agent identity tree. */
export function AgentSessionHistoryDialog({
  agent,
  selectedSessionId,
  archivedSessionIds,
  showArchived,
  onOpenSession,
  onToggleArchivedSession,
  onClose
}: {
  agent: AgentInstanceEntry
  selectedSessionId: string | null
  archivedSessionIds: ReadonlySet<string>
  showArchived: boolean
  onOpenSession: (agent: AgentInstanceEntry, session: UnifiedSessionEntry) => Promise<boolean>
  onToggleArchivedSession: (session: UnifiedSessionEntry) => void
  onClose: () => void
}) {
  const [visibleCount, setVisibleCount] = useState(20)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sessions = agent.sessions.filter(
    (session) => showArchived || !isAgentSessionArchived(session, archivedSessionIds)
  )
  const openSession = async (session: UnifiedSessionEntry): Promise<void> => {
    if (opening) {
      return
    }
    setOpening(true)
    setError(null)
    try {
      if (await onOpenSession(agent, session)) {
        onClose()
      }
    } catch {
      setError(
        translate(
          'agentStudio.directory.restoreError',
          'Unable to restore this session in the current workspace'
        )
      )
    } finally {
      setOpening(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent
        className="flex max-h-[80vh] flex-col"
        data-agent-session-history-dialog={agent.id}
      >
        <DialogHeader>
          <DialogTitle>
            {translate('agentStudio.directory.history', 'Conversation history')}: {agent.title}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'agentStudio.directory.historyDescription',
              'Choose an existing conversation for this Agent.'
            )}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-1">
            {sessions.slice(0, visibleCount).map((session) => {
              const archived = isAgentSessionArchived(session, archivedSessionIds)
              const title = session.title || session.sessionId
              const nativeArchive = agentSessionNativeArchive(session)
              return (
                <div key={session.id} className="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={opening}
                    data-agent-history-session={session.sessionId}
                    aria-current={selectedSessionId === session.sessionId ? 'true' : undefined}
                    className={cn(
                      'min-w-0 flex-1 truncate rounded px-2 py-2 text-left text-sm hover:bg-accent',
                      selectedSessionId === session.sessionId && 'bg-accent'
                    )}
                    title={title}
                    onClick={() => void openSession(session)}
                  >
                    {title}
                    {nativeArchive?.archived || session.resume?.providerArchived ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {translate(
                          'agentStudio.directory.providerArchived',
                          'Archived in original system'
                        )}
                      </span>
                    ) : null}
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={opening}
                    aria-label={
                      archived
                        ? translate(
                            'agentStudio.directory.restoreConversation',
                            'Restore conversation: {{name}}',
                            { name: title }
                          )
                        : translate(
                            'agentStudio.directory.hideConversation',
                            'Hide conversation: {{name}}',
                            { name: title }
                          )
                    }
                    title={translate(
                      'agentStudio.directory.archiveEverywhere',
                      'Archive in Agent Studio and, where supported, in the original system'
                    )}
                    onClick={() => onToggleArchivedSession(session)}
                  >
                    {archived ? (
                      <ArchiveRestore className="size-4" />
                    ) : (
                      <Archive className="size-4" />
                    )}
                  </Button>
                </div>
              )
            })}
            {sessions.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {translate(
                  'agentStudio.directory.noHistory',
                  'This Agent has no history to display yet'
                )}
              </p>
            ) : null}
          </div>
        </ScrollArea>
        {sessions.length > visibleCount ? (
          <Button variant="ghost" onClick={() => setVisibleCount((count) => count + 20)}>
            {translate('agentStudio.directory.moreSessions', 'Load more conversations')}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
