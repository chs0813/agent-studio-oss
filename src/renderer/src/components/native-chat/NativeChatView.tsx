import { NativeChatSessionGate } from './NativeChatSessionGate'
import { NativeChatResolvedView } from './NativeChatResolvedView'
import { useNativeChatStatusEntry } from './use-native-chat-status-entry'
import type { NativeChatViewProps } from './native-chat-view-types'
import { useAppStore } from '../../store'
import { getTerminalTabOwnerWorktreeId } from '../../store/slices/terminal-tab-owner-index'
import { ManagedCodexChatSessionGate } from './ManagedCodexChatSessionGate'

export type { NativeChatViewProps } from './native-chat-view-types'

/** Resolves an agent terminal into its native conversation and composer UI. */
export default function NativeChatView(props: NativeChatViewProps): React.JSX.Element {
  return <NativeChatBridgeView {...props} />
}

function NativeChatBridgeView({
  terminalTabId,
  isVisible,
  isFocusedGroup,
  paneKey: preferredPaneKey,
  targetPtyId = null,
  launchAgent,
  resolvedAgent,
  ownsTabWideLaunchDraft,
  onSwitchToTerminal,
  readTerminalScreen,
  contextMenuActions,
  standaloneTab,
  onStandaloneProviderSession
}: NativeChatViewProps): React.JSX.Element {
  const ownerWorktreeId = useAppStore((state) =>
    ownsTabWideLaunchDraft && !standaloneTab
      ? getTerminalTabOwnerWorktreeId(state.tabsByWorktree, terminalTabId)
      : null
  )
  const ownedTab = useAppStore((state) =>
    ownerWorktreeId
      ? state.tabsByWorktree[ownerWorktreeId]?.find((entry) => entry.id === terminalTabId)
      : undefined
  )
  const worktreeId = standaloneTab?.worktreeId ?? ownerWorktreeId
  const managedTab = standaloneTab ?? ownedTab
  const initialProviderSession = managedTab?.initialProviderSession
  const { entry: agentStatusEntry, paneKey } = useNativeChatStatusEntry(
    terminalTabId,
    preferredPaneKey
  )
  return (
    <ManagedCodexChatSessionGate
      managedAgentId={managedTab?.managedAgentId ?? null}
      worktreeId={worktreeId}
      tabId={terminalTabId}
      sessionId={initialProviderSession?.id ?? null}
      onProviderSession={onStandaloneProviderSession}
    >
      <NativeChatSessionGate
        paneKey={paneKey}
        launchAgent={launchAgent}
        resolvedAgent={resolvedAgent}
        agentStatusEntry={agentStatusEntry}
        initialProviderSession={initialProviderSession}
        explicitTabBinding={Boolean(initialProviderSession)}
        ptyId={targetPtyId}
      >
        {(resolution) => (
          <NativeChatResolvedView
            paneKey={resolution.paneKey}
            agent={resolution.agent}
            sessionId={resolution.sessionId}
            transcriptPath={resolution.transcriptPath}
            providerSession={initialProviderSession}
            managedAgentId={managedTab?.managedAgentId}
            startupCwd={managedTab?.startupCwd}
            isVisible={isVisible}
            isFocusedGroup={isFocusedGroup}
            targetPtyId={targetPtyId}
            terminalTabId={terminalTabId}
            ownsTabWideLaunchDraft={ownsTabWideLaunchDraft}
            onSwitchToTerminal={onSwitchToTerminal}
            readTerminalScreen={readTerminalScreen}
            contextMenuActions={contextMenuActions}
          />
        )}
      </NativeChatSessionGate>
    </ManagedCodexChatSessionGate>
  )
}
