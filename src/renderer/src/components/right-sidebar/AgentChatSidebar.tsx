import { NativeChatQueueOwner } from '../native-chat/NativeChatQueueOwner'
import { useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { agentChatSidebarCopy as copy } from '@/i18n/agent-chat-sidebar-copy'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { resolveTerminalTabTitle } from '../../../../shared/tab-title-resolution'
import { useManagedAgentDirectoryGovernance } from '../sessions/use-managed-agent-directory-governance'
import { selectAgentChatContextTab } from './agent-chat-context-tab'
import { DETAILS_CONTENT_GUARD } from './details-content-guard'
import { agentChatPositions } from './agent-chat-position'
import { useSessionArtifacts } from './use-session-artifacts'
import { useNativeChatMessageQueue } from '../native-chat/use-native-chat-message-queue'
import { StudioTicketList } from '../tickets/StudioTicketList'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'
import { AgentChatBrowser, AgentChatChanges, AgentChatProgress } from './AgentChatWorkSections'

type SidebarTab = 'work' | 'tickets' | 'details' | 'files'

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
  const writing = snapshot?.items.some((item) =>
    ['dispatching', 'submitted', 'working'].includes(item.status)
  )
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
  const governance = useManagedAgentDirectoryGovernance()
  const positions = agentChatPositions(governance.snapshot, tab.managedAgentId)
  return (
    <div className="space-y-4">
      <section className="space-y-2" data-agent-chat-work>
        <h3 className="text-xs font-medium text-muted-foreground">{copy('position')}</h3>
        {positions.length === 0 ? (
          <p className="text-muted-foreground">{copy('noPosition')}</p>
        ) : (
          positions.map((position) => (
            <div
              key={position.roleId}
              className="space-y-1 rounded-md border border-border px-3 py-2"
              data-agent-chat-position={position.roleId}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 font-medium">
                  {position.unit ? `${position.unit} · ` : ''}
                  {position.name}
                </span>
                {position.lead ? (
                  <span className="shrink-0 rounded-full bg-foreground px-2 py-0.5 text-[11px] text-background">
                    {copy('lead')}
                  </span>
                ) : null}
              </div>
              {position.reportsTo ? (
                <p className="text-xs text-muted-foreground">
                  {copy('reportsTo')} {position.reportsTo}
                </p>
              ) : null}
            </div>
          ))
        )}
      </section>
      <AgentChatProgress tabId={tab.id} />
      <AgentChatChanges tab={tab} />
      <BackgroundWork tabId={tab.id} />
      <AgentChatBrowser tab={tab} />
      <FolderLock tab={tab} />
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

/** The private chat's sidebar: what the Agent is in the organization, who it is, what it made. */
export function AgentChatSidebar(): React.JSX.Element {
  const tab = useAppStore(selectAgentChatContextTab)
  const [active, setActive] = useState<SidebarTab>('work')
  if (!tab) {
    return <p className="p-4 text-sm text-muted-foreground">{copy('selectConversation')}</p>
  }
  const tabs: SidebarTab[] = tab.managedAgentId
    ? ['work', 'tickets', 'details', 'files']
    : ['work', 'details', 'files']
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 text-sm scrollbar-sleek ${DETAILS_CONTENT_GUARD}`}
      data-agent-chat-sidebar={tab.id}
    >
      <div role="tablist" className="flex rounded-md bg-muted p-0.5">
        {tabs.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={active === value}
            className={`flex-1 rounded px-2 py-1 text-xs ${
              active === value ? 'bg-background shadow-sm' : 'text-muted-foreground'
            }`}
            onClick={() => setActive(value)}
          >
            {copy(value)}
          </button>
        ))}
      </div>
      {active === 'work' ? <WorkTab tab={tab} /> : null}
      {active === 'tickets' && tab.managedAgentId ? (
        <StudioTicketList
          agentId={tab.managedAgentId}
          agentName={(agentId) =>
            readManagedAgentInstances().find((agent) => agent.id === agentId)?.displayName ??
            agentId
          }
        />
      ) : null}
      {active === 'details' ? <DetailsTab tab={tab} /> : null}
      {active === 'files' ? <FilesTab tab={tab} /> : null}
    </div>
  )
}
