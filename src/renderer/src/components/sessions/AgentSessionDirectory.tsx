import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownAZ, Clock, Plus, RefreshCw } from 'lucide-react'
import { useAppStore } from '@/store'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import { isManagedAgentSystem } from '../../../../shared/managed-agent-types'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { useSidebarResize } from '@/hooks/useSidebarResize'
import { useUnifiedSessions } from './use-unified-sessions'
import type { RuntimeSystem, SessionSortDir, SessionSortKey, UnifiedSessionEntry } from './types'
import { AgentInstanceListItem } from './AgentInstanceListItem'
import { usePendingApprovalTargets } from '../native-chat/use-pending-native-approvals'
import { AgentSessionHistoryDialog } from './AgentSessionHistoryDialog'
import { publishAgentDirectorySelection } from './agent-directory-selection'
import { AgentSessionRenameDialog } from './AgentSessionRenameDialog'
import { useAgentSessionTabState } from './agent-session-tab-state'
import { useAgentSessionCompletions } from './agent-session-completions'
import { AgentSessionManagedAgentDialog } from './AgentSessionManagedAgentDialog'
import { openManagedAgent } from './managed-agent-open'
import { hydrateManagedAgentInstances, type ManagedAgentInstance } from './managed-agent-registry'
import { useManagedAgentDirectoryRegistry } from './use-managed-agent-directory-registry'
import { ManagedAgentNameNotice } from './ManagedAgentNameNotice'
import { createIndependentManagedAgentWorktree } from './managed-agent-worktree'
import { openAgentSession, openNativeAgentHistory } from './agent-session-open-flow'
import { useAgentSessionArchive } from './agent-session-archive-state'
import { projectAgentInstances, type AgentInstanceEntry } from './agent-instance-projection'
import {
  loadAgentSessionPaneWidth,
  MAX_AGENT_SESSION_PANE_WIDTH,
  MIN_AGENT_SESSION_PANE_WIDTH,
  persistAgentSessionPaneWidth,
  type AgentSessionSpacing as AgentSessionSpacingType
} from './agent-session-directory-helpers'
import { mergeManagedAgentInstances } from './agent-instance-managed-merge'
import { splitAgentInstancesByArchive } from './agent-instance-visibility'
import {
  ArchivedViewBanner,
  ArchivedViewToggle,
  ListRowArchiveButton
} from '../list-archive/ListArchive'
import { canNameNativeAgent } from './native-agent-name-registration'

export { AGENT_SESSION_SYSTEM_LABELS, AGENT_SESSION_SYSTEMS } from './agent-session-systems'
export {
  DEFAULT_AGENT_SESSION_SPACING,
  loadAgentSessionSpacing,
  persistAgentSessionSpacing
} from './agent-session-directory-helpers'
export {
  activateAgentChatSurface,
  resolveUnifiedTerminalTabId
} from './agent-session-directory-helpers'
export type { AgentSessionSpacing } from './agent-session-directory-helpers'

export function AgentSessionSessionPane({
  open,
  embedded = false,
  selectedSystem,
  spacing,
  onSelectSystem
}: {
  open: boolean
  embedded?: boolean
  selectedSystem: RuntimeSystem
  spacing: AgentSessionSpacingType
  onSelectSystem: (system: RuntimeSystem) => void
}): React.JSX.Element | null {
  const [paneWidth, setPaneWidth] = useState(loadAgentSessionPaneWidth)
  const handlePaneWidthChange = useCallback((width: number) => {
    setPaneWidth(width)
    persistAgentSessionPaneWidth(width)
  }, [])
  const { containerRef, onResizeStart, isResizing } = useSidebarResize<HTMLElement>({
    isOpen: open,
    width: paneWidth,
    minWidth: MIN_AGENT_SESSION_PANE_WIDTH,
    maxWidth: MAX_AGENT_SESSION_PANE_WIDTH,
    deltaSign: 1,
    setWidth: handlePaneWidthChange
  })
  const [query, setQuery] = useState('')
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null)
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const [historyAgentId, setHistoryAgentId] = useState<string | null>(null)
  const [renamingAgentId, setRenamingAgentId] = useState<string | null>(null)
  // The archived view belongs to the system it was opened in; another system opens on rows in use.
  const [archivedViewSystem, setArchivedViewSystem] = useState<RuntimeSystem | null>(null)
  const showArchived = archivedViewSystem === selectedSystem
  const [sortByName, setSortByName] = useState(false)
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const { managedInstances, setManagedInstances, registryError } =
    useManagedAgentDirectoryRegistry()
  const [sortKey] = useState<SessionSortKey>('modifiedAt')
  const [sortDir] = useState<SessionSortDir>('desc')
  const activeWorktreeId = useAppStore((state) => state.activeWorktreeId)
  const { applyOptions, loading, error, refresh } = useUnifiedSessions({
    hideTemporary: false,
    selectedSystem
  })
  const launchingAgentIdsRef = useRef(new Set<string>())
  const { archivedSessionIds, toggleArchivedSession, setAgentArchived } =
    useAgentSessionArchive(refresh)

  const grouped = useMemo(
    () => applyOptions(query, sortKey, sortDir),
    [applyOptions, query, sortKey, sortDir]
  )
  const agents = useMemo(() => {
    const projected = projectAgentInstances(Object.values(grouped).flat())
    return mergeManagedAgentInstances(
      projected,
      managedInstances.filter((entry) => entry.system === selectedSystem)
    )
  }, [grouped, managedInstances, selectedSystem])
  const { active: visibleAgents, archived: archivedAgents } = useMemo(
    () => splitAgentInstancesByArchive({ agents, archivedKeys: archivedSessionIds, sortByName }),
    [agents, archivedSessionIds, sortByName]
  )
  const pendingApprovals = usePendingApprovalTargets()
  const completions = useAgentSessionCompletions()
  const { activityByAgentId } = useAgentSessionTabState({
    open,
    selectedSystem,
    entries: agents,
    managedInstances,
    onSelectSystem,
    onSelectAgent: setSelectedAgentId,
    onSelectSession: setSelectedSessionId,
    onManagedInstancesChanged: setManagedInstances
  })
  const listedAgents = showArchived ? archivedAgents : visibleAgents
  const totalCount = listedAgents.length
  const historyAgent = agents.find((agent) => agent.id === historyAgentId) ?? null
  const renamingAgent = agents.find((agent) => agent.id === renamingAgentId) ?? null
  const selectedAgent = agents.find((agent) => agent.id === selectedAgentId) ?? null
  useEffect(() => {
    publishAgentDirectorySelection(
      selectedAgent
        ? {
            agentId: selectedAgent.id,
            title: selectedAgent.title,
            rename: canNameNativeAgent(selectedAgent)
              ? () => setRenamingAgentId(selectedAgent.id)
              : null,
            history:
              selectedAgent.sessions.length > 0 ? () => setHistoryAgentId(selectedAgent.id) : null
          }
        : null
    )
  }, [selectedAgent])
  useEffect(() => () => publishAgentDirectorySelection(null), [])

  const workspace = useMemo(() => {
    const store = useAppStore.getState()
    const workspaceId = activeWorktreeId ?? FLOATING_TERMINAL_WORKTREE_ID
    const worktree = store.allWorktrees?.().find((entry) => entry.id === workspaceId)
    return { id: workspaceId, path: worktree?.path ?? null, repoId: worktree?.repoId ?? null }
  }, [activeWorktreeId])

  const createIndependentWorktree = useCallback(
    (args: { workspaceId: string; system: RuntimeSystem; displayName: string }) =>
      createIndependentManagedAgentWorktree(args),
    []
  )

  const openManagedAgentAndRefresh = useCallback(
    async (instance: ManagedAgentInstance) => {
      await openManagedAgent(instance)
      setManagedInstances(await hydrateManagedAgentInstances())
    },
    [setManagedInstances]
  )

  const openNativeHistorySession = useCallback(
    (agent: AgentInstanceEntry, history: UnifiedSessionEntry) =>
      openNativeAgentHistory(agent, history, {
        selectAgent: setSelectedAgentId,
        selectSession: setSelectedSessionId
      }),
    []
  )

  const handleOpenAgent = useCallback(
    (agent: AgentInstanceEntry) =>
      openAgentSession(agent, {
        selectAgent: setSelectedAgentId,
        openManaged: openManagedAgentAndRefresh,
        openNativeHistory: openNativeHistorySession,
        launchingAgentIds: launchingAgentIdsRef.current
      }),
    [openManagedAgentAndRefresh, openNativeHistorySession]
  )

  if (!open) {
    return null
  }
  return (
    <aside
      ref={embedded ? undefined : containerRef}
      data-agent-session-pane
      data-agent-session-system-agents={selectedSystem}
      // The terminal surface owns the single border-l at this seam. Keeping a
      // second border-r here makes the divider look doubled and leaves the
      // visible drag target offset from the actual pane edge.
      className={cn(
        'relative flex h-full min-h-0 flex-col overflow-hidden bg-background',
        embedded ? 'w-full flex-1' : 'shrink-0'
      )}
      style={embedded ? undefined : { width: paneWidth }}
    >
      {!embedded ? (
        <button
          type="button"
          data-agent-session-pane-resize-handle
          aria-label={translate('agentStudio.directory.resizeAria', 'Resize the Agent session bar')}
          title={translate('agentStudio.directory.resizeTitle', 'Drag to resize the session bar')}
          onMouseDown={onResizeStart}
          className={cn(
            'group absolute right-0 top-0 z-20 flex h-full w-3 cursor-col-resize items-stretch justify-end',
            isResizing && 'bg-ring/10'
          )}
        >
          <span
            className={cn(
              'h-full w-px bg-transparent transition-colors group-hover:bg-ring/50',
              isResizing && 'bg-ring'
            )}
          />
        </button>
      ) : null}
      {/* Why 36px and outside the scroll area: it is this column's part of the window's one
          top bar, aligned with the traffic lights and the other columns' headers. The left
          inset leaves room for the Back/Forward pair that overlays this corner. */}
      <div
        data-agent-session-directory-header
        className={cn(
          'flex h-9 shrink-0 items-center gap-1 border-b',
          embedded ? 'pl-3 pr-10' : 'pl-3 pr-1.5'
        )}
      >
        {/* The system is named by the highlighted submenu entry; the band keeps the tools. */}
        <span className="flex-1" />
        <div className="flex shrink-0 items-center gap-0.5">
          <ArchivedViewToggle
            pressed={showArchived}
            count={archivedAgents.length}
            onPressedChange={(pressed) => setArchivedViewSystem(pressed ? selectedSystem : null)}
          />
          {(
            [
              {
                pressed: !sortByName,
                onToggle: () => setSortByName((value) => !value),
                label: sortByName
                  ? translate('agentStudio.directory.nameOrder', 'Name order')
                  : translate('agentStudio.directory.recentOrder', 'Recent first'),
                icon: sortByName ? ArrowDownAZ : Clock
              }
            ] as const
          ).map(({ pressed, onToggle, label, icon: Icon }) => (
            <Button
              key={label}
              variant="ghost"
              size="icon"
              className={cn('size-7', pressed ? 'text-foreground' : 'text-muted-foreground')}
              aria-pressed={pressed}
              aria-label={label}
              title={label}
              onClick={onToggle}
            >
              <Icon className="size-3.5" />
            </Button>
          ))}
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => void refresh()}
            disabled={loading}
            aria-label={translate('agentStudio.directory.refresh', 'Refresh sessions')}
            title={translate('agentStudio.directory.refresh', 'Refresh sessions')}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={translate('agentStudio.directory.create', 'New')}
            onClick={() => setCreateDialogOpen(true)}
            disabled={!isManagedAgentSystem(selectedSystem)}
            title={
              !isManagedAgentSystem(selectedSystem)
                ? translate('agentStudio.native.creationPending', '该系统的岗位创建正在接入')
                : undefined
            }
            data-create-managed-agent
          >
            <Plus className="size-4" />
          </Button>
        </div>
      </div>
      <ScrollArea className="min-h-0 flex-1" viewportClassName="[&>div]:!block">
        <div className="shrink-0 border-b px-3 py-2">
          <Input
            data-agent-session-search
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-7 text-xs"
            // The Agent count lives here rather than in the header, which is reserved for controls.
            placeholder={
              loading
                ? translate('agentStudio.directory.loading', 'Loading…')
                : translate('agentStudio.directory.searchCount', 'Search {{count}} Agents…', {
                    count: totalCount
                  })
            }
          />
        </div>
        {error ? (
          <div className="mx-3 mt-2 rounded border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
            {translate('agentStudio.directory.loadError', 'Load failed:')}
            {error}
          </div>
        ) : null}
        <ManagedAgentNameNotice instances={managedInstances} error={registryError} />
        <div className="flex flex-col px-2 py-3" style={{ gap: `${spacing.level2}px` }}>
          {loading ? (
            <div className="space-y-2 px-1">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="h-12 animate-pulse rounded-md bg-muted" />
              ))}
            </div>
          ) : (
            <>
              {showArchived ? <ArchivedViewBanner count={totalCount} /> : null}
              {totalCount === 0 ? (
                <div className="px-2 py-12 text-center text-xs text-muted-foreground">
                  {showArchived
                    ? translate('agentStudio.listArchive.emptyArchived', '没有已归档的会话')
                    : translate(
                        'agentStudio.directory.empty',
                        'No visible Agents in the current system'
                      )}
                </div>
              ) : (
                listedAgents.map((agent) => (
                  <div key={agent.id} className="group/list-row relative flex min-w-0">
                    <AgentInstanceListItem
                      entry={agent}
                      onOpen={handleOpenAgent}
                      selected={agent.id === selectedAgentId}
                      activity={showArchived ? null : (activityByAgentId[agent.id] ?? null)}
                      working={
                        !showArchived &&
                        completions.runningAgentIds.has(agent.managed?.id ?? agent.id)
                      }
                      completed={
                        !showArchived &&
                        completions.unseenAgentIds.has(agent.managed?.id ?? agent.id)
                      }
                      awaitingApproval={
                        pendingApprovals.agentIds.has(agent.managed?.id ?? agent.id) ||
                        agent.sessions.some((session) =>
                          pendingApprovals.sessionIds.has(session.sessionId)
                        )
                      }
                    />
                    <ListRowArchiveButton
                      archived={showArchived}
                      name={agent.title}
                      onClick={() => setAgentArchived(agent, !showArchived)}
                    />
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </ScrollArea>
      {historyAgent ? (
        <AgentSessionHistoryDialog
          key={historyAgent.id}
          agent={historyAgent}
          selectedSessionId={selectedSessionId}
          archivedSessionIds={archivedSessionIds}
          showArchived
          onOpenSession={openNativeHistorySession}
          onToggleArchivedSession={toggleArchivedSession}
          onClose={() => setHistoryAgentId(null)}
        />
      ) : null}
      {renamingAgent ? (
        <AgentSessionRenameDialog agent={renamingAgent} onClose={() => setRenamingAgentId(null)} />
      ) : null}
      <AgentSessionManagedAgentDialog
        open={createDialogOpen}
        defaultSystem={selectedSystem}
        workspaceId={workspace.id}
        workspacePath={workspace.path}
        canCreateIndependentWorktree={Boolean(workspace.repoId)}
        onCreateIndependentWorktree={createIndependentWorktree}
        onOpenChange={setCreateDialogOpen}
        onOpenAgent={openManagedAgentAndRefresh}
        onInstancesChanged={setManagedInstances}
      />
    </aside>
  )
}
