import {
  History,
  MessageSquare,
  MoreHorizontal,
  PanelRight,
  Pencil,
  SquareTerminal
} from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { Button } from '@/components/ui/button'
import { BusinessDetailsButton } from '@/app-shell/business-details-slot'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useAgentDirectorySelection } from '@/components/sessions/agent-directory-selection'
import { useAppStore } from '@/store'
import { resolveTerminalTabTitle } from '../../../../shared/tab-title-resolution'
import { selectAgentChatContextTab } from '@/components/right-sidebar/agent-chat-context-tab'
import {
  AgentChatOverviewToggle,
  useAgentChatBrowserAutoOpen
} from '@/components/right-sidebar/AgentChatOverview'
import { RoomAvatar } from '@/components/rooms/RoomAvatar'
import { AgentGlobalActivity } from '../studio-ops/AgentGlobalActivity'
import { readManagedAgentInstances } from '@/components/sessions/managed-agent-registry'
import {
  isAgentChatSessionTabId,
  openAgentChatSession
} from '@/components/sessions/agent-chat-session'
import {
  canOpenAgentChatInTerminal,
  openAgentChatInTerminal
} from '@/components/sessions/agent-chat-session-terminal'

/**
 * The conversation column's part of the window's one 36px top bar: who this chat is
 * with, on which system, in which folder. Its overview card summarizes the chat's work, and the
 * side panel toggle opens the wide panel beside it, where pages and details are shown.
 */
export function AgentChatHeader(): React.JSX.Element | null {
  const tab = useAppStore(selectAgentChatContextTab)
  const selection = useAgentDirectorySelection()
  useAgentChatBrowserAutoOpen(tab)
  if (!tab) {
    // Keeps the top band continuous while no chat is selected.
    return <div data-agent-chat-header="none" className="h-9 shrink-0 border-b border-l" />
  }
  const primaryOwners = readManagedAgentInstances().filter(
    (entry) =>
      entry.system === tab.launchAgent &&
      entry.providerSession?.id === tab.initialProviderSession?.id
  )
  const activityAgentId =
    tab.managedAgentId ?? (primaryOwners.length === 1 ? primaryOwners[0].id : undefined)
  const title = resolveTerminalTabTitle(tab, false)
  const folder = tab.startupCwd?.split(/[\\/]/).findLast((part) => part.length > 0) ?? null
  const meta = [tab.launchAgent, folder].filter(Boolean).join(' · ')
  return (
    <header
      data-agent-chat-header={tab.id}
      className="flex h-9 shrink-0 items-center gap-2 border-b px-4"
    >
      <RoomAvatar
        id={tab.managedAgentId ?? tab.id}
        name={title}
        size="sm"
        icon={MessageSquare}
        className="scale-[0.8]"
      />
      <h2 className="min-w-0 shrink truncate text-sm font-semibold">{title}</h2>
      {activityAgentId ? <AgentGlobalActivity agentId={activityAgentId} showIdle /> : null}
      {meta ? (
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={tab.startupCwd}>
          {meta}
        </span>
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {/* Only a chat without a terminal tab offers this; a tab-backed chat is already one. */}
        {isAgentChatSessionTabId(tab.id) && canOpenAgentChatInTerminal(tab) ? (
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0"
            data-agent-chat-open-terminal
            onClick={() => void openAgentChatInTerminal(tab)}
          >
            <SquareTerminal className="size-3.5" />
            {translate('agentStudio.chat.openInTerminal', 'Open in terminal')}
          </Button>
        ) : null}
        {/* A terminal resumed from a chat offers the way back; the chat's own button returns here. */}
        {!isAgentChatSessionTabId(tab.id) && tab.initialProviderSession && tab.launchAgent ? (
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0"
            data-agent-chat-back-to-chat
            onClick={() =>
              openAgentChatSession({
                agent: tab.launchAgent!,
                worktreeId: tab.worktreeId,
                providerSession: tab.initialProviderSession!,
                ...(tab.managedAgentId ? { managedAgentId: tab.managedAgentId } : {}),
                cwd: tab.startupCwd ?? null,
                ...(tab.customTitle ? { title: tab.customTitle } : {})
              })
            }
          >
            <MessageSquare className="size-3.5" />
            {translate('agentStudio.chat.backToChat', 'Back to chat')}
          </Button>
        ) : null}
        {selection && (selection.rename || selection.history) ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                data-agent-directory-actions={selection.agentId}
                aria-label={translate('agentStudio.chat.moreActions', 'More conversation actions')}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            {/* Why every change to the chat lives here: the details pane only shows facts. */}
            <DropdownMenuContent align="end">
              {selection.rename ? (
                <DropdownMenuItem onSelect={selection.rename}>
                  <Pencil />
                  {translate('agentStudio.chat.renameAgent', 'Rename')}
                </DropdownMenuItem>
              ) : null}
              {selection.history ? (
                <DropdownMenuItem onSelect={selection.history}>
                  <History />
                  {translate('agentStudio.chat.conversationHistory', 'Conversation history')}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <AgentChatOverviewToggle tab={tab} />
        <BusinessDetailsButton
          size="icon-sm"
          aria-label={translate('agentStudio.chat.sidePanel', 'Side panel')}
        >
          <PanelRight />
        </BusinessDetailsButton>
      </div>
    </header>
  )
}
