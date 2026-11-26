import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { pendingLoadingToast } from '@/lib/pending-loading-toast'
import { rememberSelectedRoom } from '../rooms/room-workspace-cache'
import { setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'
import { useAppStore } from '@/store'
import { bindingManagedAgentId } from './managed-agent-binding-identity'
import type { AgentChatDestination } from '../../../../shared/ui-chrome-types'
import type { AgentProviderSessionMetadata } from '../../../../shared/agent-session-resume'
import type { SessionAgent } from '../../../../shared/session-agent'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { isRetiredProviderSession } from '../../../../shared/managed-agent-retired-sessions'

const AGENT_CHAT_SESSION_PREFIX = 'agent-chat:'

/** The id a standalone chat uses wherever a tab id is expected. It never names a real
 *  tab, so tab lookups miss and nothing mounts a terminal for it. */
export function agentChatSessionTabId(agent: SessionAgent, sessionId: string): string {
  return `${AGENT_CHAT_SESSION_PREFIX}${agent}:${sessionId}`
}

export function isAgentChatSessionTabId(id: string | null | undefined): boolean {
  return Boolean(id?.startsWith(AGENT_CHAT_SESSION_PREFIX))
}

export type AgentChatSessionTarget = {
  destination?: AgentChatDestination
  agent: SessionAgent
  worktreeId: string
  providerSession: AgentProviderSessionMetadata
  managedAgentId?: string
  cwd?: string | null
  title?: string
  /**
   * What a session that belongs to a Room opens. `room` (default) goes to the Room, for entries
   * that mean "where this was handled". `private` is for the private-chat page: the Agent's own
   * private session opens instead, so a member's Room sessions never hide its private chat.
   */
  roomSession?: 'room' | 'private'
}

/** A tab-shaped record for a chat shown without a terminal tab. The header, details and
 *  artifacts read it like a tab; it is never added to `tabsByWorktree`. */
export function buildAgentChatSessionTab(target: AgentChatSessionTarget): TerminalTab {
  const id = agentChatSessionTabId(target.agent, target.providerSession.id)
  return {
    id,
    ptyId: null,
    worktreeId: target.worktreeId,
    title: target.title ?? '',
    customTitle: target.title?.trim() ? target.title : null,
    color: null,
    viewMode: 'chat',
    sortOrder: 0,
    createdAt: 0,
    launchAgent: target.agent,
    initialProviderSession: target.providerSession,
    ...(target.managedAgentId ? { managedAgentId: target.managedAgentId } : {}),
    ...(target.cwd ? { startupCwd: target.cwd } : {})
  }
}

/** Shows a local provider-run chat on the sessions page without creating a terminal tab. */
export async function openAgentChatSession(target: AgentChatSessionTarget): Promise<boolean> {
  const done = pendingLoadingToast(translate('common.loading', 'Loading...'))
  let primary: AgentChatSessionTarget = target
  try {
    const instances = await window.api.managedAgents.list()
    const candidates = instances.filter((entry) =>
      target.managedAgentId
        ? entry.id === target.managedAgentId
        : entry.system === target.agent &&
          (entry.providerSession?.id === target.providerSession.id ||
            isRetiredProviderSession(entry, target.providerSession.id))
    )
    const registered = candidates.length === 1 ? candidates[0] : undefined
    if (registered && isRetiredProviderSession(registered, target.providerSession.id)) {
      toast.message(
        translate(
          'agentStudio.sessionPage.retiredSessionOpenedCurrent',
          'That session was renewed; opened {{name}}’s current session instead.',
          { name: registered.displayName }
        )
      )
    }
    if (registered) {
      if (registered.system !== target.agent) {
        throw new Error('managed_agent_primary_session_unavailable')
      }
      const room = await window.api.roomV2.findSessionLocation({
        provider: target.agent,
        agentId: registered.id,
        sessionId: target.providerSession.id
      })
      const privateSession =
        room && target.roomSession === 'private' && registered.providerSession
          ? registered.providerSession
          : null
      const privateIsRoom =
        privateSession &&
        (privateSession.id === target.providerSession.id ||
          (await window.api.roomV2.findSessionLocation({
            provider: target.agent,
            agentId: registered.id,
            sessionId: privateSession.id
          })))
      if (room && privateSession && !privateIsRoom) {
        toast.message(
          translate(
            'agentStudio.sessionPage.roomSessionOpenedPrivate',
            'That session belongs to the group {{room}}; opened the private chat instead.',
            { room: room.title }
          )
        )
      } else if (room) {
        rememberSelectedRoom(room.roomId)
        setPendingRoomFocus({ target: { kind: 'room', roomId: room.roomId }, events: [] })
        useAppStore.getState().openProjectExtension('rooms')
        return true
      }
      if (!registered.providerSession) {
        throw new Error('managed_agent_primary_session_unavailable')
      }
      primary = {
        ...target,
        providerSession: registered.providerSession,
        managedAgentId: bindingManagedAgentId(registered).managedAgentId,
        worktreeId:
          target.providerSession.id === registered.providerSession.id
            ? target.worktreeId
            : registered.workspaceId,
        cwd: registered.workspacePath,
        title: registered.displayName
      }
    }
  } catch {
    toast.error(
      translate(
        'agentStudio.pendingActions.targetUnavailable',
        'The original processing location is currently unavailable'
      )
    )
    return false
  } finally {
    done()
  }
  const store = useAppStore.getState()
  // A project chat brings its project's file and Git tools along, as its tab did.
  if (
    primary.worktreeId !== FLOATING_TERMINAL_WORKTREE_ID &&
    store.activeWorktreeId !== primary.worktreeId
  ) {
    store.setActiveWorktree(primary.worktreeId)
  }
  store.setAgentChatSession(buildAgentChatSessionTab(primary))
  const destination = target.destination ?? 'agent-chats'
  if (store.activeProjectExtension !== destination) {
    store.openProjectExtension(destination)
  }
  return true
}

export function activateAgentChatSurface(
  store: {
    setActiveWorktree: (id: string) => void
    setActiveTab: (id: string) => void
    setActiveTabType: (type: 'terminal') => void
    setActiveView: (view: 'terminal') => void
    closeProjectExtension?: () => void
    tabsByWorktree?: Record<string, TerminalTab[]>
    activeProjectExtension?: string | null
    selectAgentChatTab?: (tabId: string) => void
    openProjectExtension?: (view: AgentChatDestination) => void
  },
  target: { worktreeId: string; tabId: string; destination?: AgentChatDestination }
): void | Promise<void> {
  const tab = store.tabsByWorktree?.[target.worktreeId]?.find((entry) => entry.id === target.tabId)
  if (
    tab?.viewMode === 'chat' &&
    (target.destination || store.activeProjectExtension === 'agent-chats')
  ) {
    if (tab.launchAgent && tab.initialProviderSession) {
      return openAgentChatSession({
        destination: target.destination,
        agent: tab.launchAgent,
        worktreeId: target.worktreeId,
        providerSession: tab.initialProviderSession,
        managedAgentId: tab.managedAgentId,
        cwd: tab.startupCwd,
        title: tab.customTitle ?? tab.title
      }).then(() => undefined)
    }
    toast.error(
      translate(
        'agentStudio.pendingActions.targetUnavailable',
        'The original processing location is currently unavailable'
      )
    )
    return
  }
  if (target.destination === 'agent-chats') {
    toast.error(
      translate(
        'agentStudio.pendingActions.targetUnavailable',
        'The original processing location is currently unavailable'
      )
    )
    return
  }
  store.setActiveWorktree(target.worktreeId)
  store.setActiveTab(target.tabId)
  store.setActiveTabType('terminal')
  store.setActiveView('terminal')
  if (target.destination) {
    store.selectAgentChatTab?.(target.tabId)
    store.openProjectExtension?.(target.destination)
  } else {
    store.closeProjectExtension?.()
  }
}
