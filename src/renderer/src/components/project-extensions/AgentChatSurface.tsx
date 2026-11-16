import { useCallback } from 'react'
import { useAppStore } from '@/store'
import NativeChatView from '@/components/native-chat/NativeChatView'
import { buildAgentChatSessionTab } from '@/components/sessions/agent-chat-session'
import type { AgentProviderSessionMetadata } from '../../../../shared/agent-session-resume'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'

/**
 * A local provider-run chat on the sessions page, without a terminal tab behind it.
 *
 * Why: the chat used to be drawn over a terminal tab created for it, and each tab started an
 * idle login shell the chat never used. The provider session already carries the
 * conversation, so the chat binds to it directly and no pane or PTY exists.
 */
export function AgentChatSurface({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const followProviderSession = useCallback(
    (providerSession: AgentProviderSessionMetadata) => {
      const store = useAppStore.getState()
      if (store.agentChatSession?.id !== tab.id || !tab.launchAgent) {
        return
      }
      store.setAgentChatSession(
        buildAgentChatSessionTab({
          agent: tab.launchAgent,
          worktreeId: tab.worktreeId,
          providerSession,
          managedAgentId: tab.managedAgentId,
          cwd: tab.startupCwd,
          title: tab.customTitle ?? tab.title
        })
      )
    },
    [tab]
  )
  return (
    <div
      className="native-chat-pane-shell relative flex min-h-0 min-w-0 flex-1 flex-col border-l bg-background"
      data-agent-chat-surface={tab.id}
    >
      <NativeChatView
        key={tab.id}
        terminalTabId={tab.id}
        paneKey={`${tab.id}:`}
        isVisible
        isFocusedGroup
        launchAgent={tab.launchAgent ?? null}
        resolvedAgent={tab.launchAgent ?? null}
        ownsTabWideLaunchDraft
        standaloneTab={tab}
        onStandaloneProviderSession={followProviderSession}
      />
    </div>
  )
}
