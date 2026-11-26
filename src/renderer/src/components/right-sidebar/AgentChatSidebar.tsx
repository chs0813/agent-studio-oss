import { NativeChatQueueOwner } from '../native-chat/NativeChatQueueOwner'
import { useMemo } from 'react'
import { ExternalLink, Globe, Maximize2, Minimize2, X } from 'lucide-react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { agentChatSidebarCopy as copy } from '@/i18n/agent-chat-sidebar-copy'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { resolveTerminalTabTitle } from '../../../../shared/tab-title-resolution'
import { useManagedAgentDirectoryGovernance } from '../sessions/use-managed-agent-directory-governance'
import { selectAgentChatContextTab } from './agent-chat-context-tab'
import { DETAILS_CONTENT_GUARD } from './details-content-guard'
import { AgentChatPlacement } from './AgentChatPlacement'
import { useSessionArtifacts } from './use-session-artifacts'
import { useNativeChatMessageQueue } from '../native-chat/use-native-chat-message-queue'
import { StudioTicketList } from '../tickets/StudioTicketList'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'
import { AgentChatChanges, AgentChatProgress } from './AgentChatWorkSections'
import {
  AgentChatBrowser,
  moveBrowserToWorkspace,
  useAgentChatBrowsers,
  useAgentChatPanelBrowser
} from './AgentChatBrowser'
import type { AgentChatPanelView } from '@/store/slices/editor/actions/right-sidebar-state'
import { isActiveNativeChatQueueStatus } from '../../../../shared/native-chat-message-queue'

function canOpenArtifact(uri: string): boolean {
  try {
    const parsed = new URL(uri)
    return parsed.protocol === 'file:' && (!parsed.hostname || parsed.hostname === 'localhost')
  } catch {
    return false
  }
}

function BackgroundWork({ tabId }: { tabId: string }): React.JSX.Element {
  const work = useAppStore((state) =>
    state.agentChatWork?.tabId === tabId ? state.agentChatWork.items : null
  )
  return (
    <section className="space-y-2" data-agent-chat-background>
      <h3 className="text-xs font-medium text-muted-foreground">{copy('background')}</h3>
      {!work?.length ? (
        <p className="text-muted-foreground">{copy('noBackground')}</p>
      ) : (
        work.map((item) => (
          <div
            key={item.id}
            className="flex items-center gap-2 rounded-md border border-border px-3 py-2"
            data-agent-chat-work-item={item.state}
          >
            <span
              aria-hidden
              className={`size-2 shrink-0 rounded-full ${
                item.state === 'running'
                  ? 'animate-pulse bg-foreground'
                  : item.state === 'failed'
                    ? 'bg-destructive'
                    : 'bg-muted-foreground'
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate" title={item.title}>
                {item.title}
              </p>
              <p className="text-xs text-muted-foreground">
                {copy(item.kind === 'subagent' ? 'subagent' : 'command')} · {copy(item.state)}
              </p>
            </div>
          </div>
        ))
      )}
    </section>
  )
}

function FolderLock({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const sessionId = tab.initialProviderSession?.id
  const binding = useMemo(
    () =>
      // A host without the native queue (web, tests) has no lock to show.
      tab.launchAgent && sessionId && typeof window.api?.nativeChat?.getQueue === 'function'
        ? {
            agent: tab.launchAgent,
            sessionId,
            ...(tab.managedAgentId ? { managedAgentId: tab.managedAgentId } : {}),
            ...(tab.startupCwd ? { cwd: tab.startupCwd } : {})
          }
        : null,
    [tab.launchAgent, sessionId, tab.managedAgentId, tab.startupCwd]
  )
  const { snapshot } = useNativeChatMessageQueue(binding)
  const holder = snapshot?.folderHolder
  const holderName = holder?.managedAgentId
    ? readManagedAgentInstances().find((agent) => agent.id === holder.managedAgentId)?.displayName
    : undefined
  const writing = snapshot?.items.some((item) => isActiveNativeChatQueueStatus(item.status))
  const message = !tab.startupCwd
    ? copy('noFolder')
    : snapshot?.blockedReason === 'folder_busy'
      ? holder?.state === 'unknown'
        ? copy('folderUnconfirmed')
        : copy('folderWaiting').replace('{{agent}}', holderName ?? holder?.agent ?? '')
      : snapshot?.blockedReason === 'external_unknown'
        ? copy('folderUnconfirmed')
        : writing || snapshot?.blockedReason === 'external_working'
          ? copy('folderWriting')
          : copy('folderFree')
  return (
    <section className="space-y-2" data-agent-chat-folder-lock>
      <h3 className="text-xs font-medium text-muted-foreground">{copy('folderLock')}</h3>
      <p className={snapshot?.blockedReason === 'folder_busy' ? '' : 'text-muted-foreground'}>
        {message}
      </p>
      {holder ? (
        <NativeChatQueueOwner
          key={`${holder.agent}:${holder.managedAgentId}:${holder.sessionId}`}
          owner={holder}
          displayName={holderName}
        />
      ) : null}
    </section>
  )
}

function WorkTab({ tab }: { tab: TerminalTab }): React.JSX.Element {
  return (
    <div className="space-y-4">
      <AgentChatProgress tabId={tab.id} />
      <FolderLock tab={tab} />
    </div>
  )
}

/** Where the Agent sits in the organization and who it is. */
function SetupTab({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const governance = useManagedAgentDirectoryGovernance()
  return (
    <div className="space-y-4">
      <AgentChatPlacement tab={tab} snapshot={governance.snapshot} />
      <DetailsTab tab={tab} />
    </div>
  )
}

function DetailsTab({ tab }: { tab: TerminalTab }): React.JSX.Element {
  return (
    <dl className="space-y-3" data-agent-chat-details>
      <div>
        <dt className="text-xs text-muted-foreground">{copy('name')}</dt>
        <dd className="break-words font-medium">{resolveTerminalTabTitle(tab, false)}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">{copy('system')}</dt>
        <dd>{tab.launchAgent ?? copy('unknown')}</dd>
      </div>
      {tab.startupCwd ? (
        <div>
          <dt className="text-xs text-muted-foreground">{copy('startupDirectory')}</dt>
          <dd className="break-all">{tab.startupCwd}</dd>
        </div>
      ) : null}
      {tab.managedAgentId || tab.initialProviderSession ? (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">{copy('advanced')}</summary>
          <div className="mt-2 space-y-2">
            {tab.managedAgentId ? (
              <div>
                <dt className="text-muted-foreground">{copy('agentIdentity')}</dt>
                <dd className="break-all">{tab.managedAgentId}</dd>
              </div>
            ) : null}
            {tab.initialProviderSession ? (
              <div>
                <dt className="text-muted-foreground">{copy('openedSession')}</dt>
                <dd className="break-all">{tab.initialProviderSession.id}</dd>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </dl>
  )
}

function FilesTab({ tab }: { tab: TerminalTab }): React.JSX.Element {
  return (
    <div className="space-y-4">
      <AgentChatChanges tab={tab} />
      <section className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">{copy('artifacts')}</h3>
        <SessionArtifacts tab={tab} />
      </section>
    </div>
  )
}

function SessionArtifacts({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const { request, state, refresh } = useSessionArtifacts(tab)
  const result = state.phase === 'resolved' ? state.result : null
  const references =
    result?.status === 'ready' ? result.tasks.flatMap((task) => task.artifactRefs) : []
  const message =
    state.phase === 'loading'
      ? copy('artifactsLoading')
      : result?.status === 'error'
        ? copy('artifactsError')
        : copy('noArtifacts')
  return (
    <section className="space-y-2" data-agent-chat-files>
      {references.length === 0 ? (
        <p className="text-muted-foreground">{message}</p>
      ) : (
        <ul className="space-y-2">
          {references.map((reference) => (
            <li
              key={reference.refId}
              className="flex items-center gap-2 rounded-md border border-border px-3 py-2"
            >
              <span className="min-w-0 flex-1 truncate" title={reference.uri}>
                {decodeURIComponent(reference.uri.split('/').at(-1) ?? reference.uri)}
              </span>
              {canOpenArtifact(reference.uri) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void window.api.shell.openFileUri(reference.uri)}
                >
                  {copy('open')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {request ? (
        <Button size="sm" variant="ghost" disabled={state.phase === 'loading'} onClick={refresh}>
          {copy('refresh')}
        </Button>
      ) : null}
    </section>
  )
}

const VIEW_TITLE_KEY = {
  browser: 'browser',
  work: 'work',
  files: 'files',
  subagents: 'subagents',
  tickets: 'tickets',
  setup: 'setup'
} as const satisfies Record<AgentChatPanelView, string>

function PanelAction({
  label,
  onClick,
  children,
  ...data
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
} & Record<`data-${string}`, string>): React.JSX.Element {
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={label}
      title={label}
      onClick={onClick}
      {...data}
    >
      {children}
    </Button>
  )
}

/**
 * The private chat's side panel. Like AGY and Codex it is a wide pane beside the conversation:
 * the chat's live browser pages, or the one overview detail the reader opened from the header.
 */
export function AgentChatSidebar(): React.JSX.Element {
  const tab = useAppStore(selectAgentChatContextTab)
  const requestedView = useAppStore((state) => state.agentChatPanelView)
  const expanded = useAppStore((state) => state.agentChatPanelExpanded)
  const setExpanded = useAppStore((state) => state.setAgentChatPanelExpanded)
  const setRightSidebarOpen = useAppStore((state) => state.setRightSidebarOpen)
  const showAgentChatPanel = useAppStore((state) => state.showAgentChatPanel)
  const browsers = useAgentChatBrowsers(tab)
  const selected = useAgentChatPanelBrowser(browsers)
  if (!tab) {
    return <p className="p-4 text-sm text-muted-foreground">{copy('selectConversation')}</p>
  }
  // A chat without pages opens on its progress; a chat without an identity has no tickets.
  const view: AgentChatPanelView =
    (requestedView === 'browser' && browsers.length === 0) ||
    (requestedView === 'tickets' && !tab.managedAgentId)
      ? 'work'
      : requestedView
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-agent-chat-sidebar={tab.id}>
      <div
        className="flex h-[36px] shrink-0 items-center gap-1 border-b border-border px-3 right-sidebar-header-side-inset right-sidebar-header-drag"
        data-agent-chat-panel-header={view}
      >
        <span className="min-w-0 flex-1 truncate text-xs font-semibold">
          {copy(VIEW_TITLE_KEY[view])}
        </span>
        {view !== 'browser' && browsers.length > 0 ? (
          <PanelAction label={copy('browser')} onClick={() => showAgentChatPanel('browser')}>
            <Globe />
          </PanelAction>
        ) : null}
        {view === 'browser' && selected ? (
          <PanelAction
            label={copy('moveToWorkspace')}
            onClick={() => moveBrowserToWorkspace(selected)}
            data-agent-chat-move-to-workspace={selected.id}
          >
            <ExternalLink />
          </PanelAction>
        ) : null}
        {view === 'browser' ? (
          <PanelAction
            label={copy(expanded ? 'restorePanel' : 'expandPanel')}
            onClick={() => setExpanded(!expanded)}
            data-agent-chat-panel-expand={expanded ? 'on' : 'off'}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </PanelAction>
        ) : null}
        <PanelAction label={copy('closePanel')} onClick={() => setRightSidebarOpen(false)}>
          <X />
        </PanelAction>
      </div>
      {view === 'browser' ? (
        <AgentChatBrowser browsers={browsers} selected={selected} />
      ) : (
        <div
          className={`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 text-sm scrollbar-sleek ${DETAILS_CONTENT_GUARD}`}
          data-agent-chat-panel-view={view}
        >
          {view === 'work' ? <WorkTab tab={tab} /> : null}
          {view === 'tickets' && tab.managedAgentId ? (
            <StudioTicketList
              agentId={tab.managedAgentId}
              agentName={(agentId) =>
                readManagedAgentInstances().find((agent) => agent.id === agentId)?.displayName ??
                agentId
              }
            />
          ) : null}
          {view === 'files' ? <FilesTab tab={tab} /> : null}
          {view === 'subagents' ? <BackgroundWork tabId={tab.id} /> : null}
          {view === 'setup' ? <SetupTab tab={tab} /> : null}
        </div>
      )}
    </div>
  )
}
