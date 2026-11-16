import { LinkActionPopover } from '@/components/link-actions/LinkActionPopover'
import { formatShortcutLabel } from '@/hooks/useShortcutLabel'
import { getShortcutPlatform } from '@/lib/shortcut-platform'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { hermesProfileFromTranscriptPath } from '../../../../shared/hermes-profile-identity'
import { useAppStore } from '../../store'
import {
  appendCommandMarkerCache,
  readCommandMarkerCache,
  type NativeChatCommandMarker
} from './native-chat-command-marker'
import {
  prunePendingSends,
  readPendingSendCache,
  shouldPruneLaunchPrompt,
  writePendingSendCache,
  type NativeChatPendingSend
} from './native-chat-pending'
import { selectNativeChatRuntimeEnvironmentId } from './native-chat-runtime-owner'
import { matchNativeChatSplitShortcut } from './native-chat-split-shortcut'
import {
  shouldFocusNativeChatComposerFromEditingKey,
  shouldFocusNativeChatPaneFromPointerTarget,
  shouldRedirectNativeChatTyping
} from './native-chat-typing-redirect'
import { selectNativeChatViewState } from './native-chat-view-state'
import type { NativeChatResolvedViewProps } from './native-chat-view-types'
import {
  shouldClearNativeChatWorkingSuppression,
  shouldShowNativeChatWorking
} from './native-chat-working-suppression'
import { NativeChatComposer, type NativeChatComposerHandle } from './NativeChatComposer'
import { NativeChatSessionContextUsage } from './NativeChatContextUsageIndicator'
import { NativeChatTranscriptState } from './NativeChatEmptyState'
import { NativeChatInteractiveCard } from './NativeChatInteractiveCard'
import { NativeChatMessageList } from './NativeChatMessageList'
import { useNativeChatCanSend } from './use-native-chat-can-send'
import { useNativeChatComposerRevealFocus } from './use-native-chat-composer-reveal-focus'
import {
  emptyNativeChatContextMenuActions,
  useNativeChatContextMenu
} from './use-native-chat-context-menu'
import { useNativeChatFileLinkContext } from './use-native-chat-file-link-context'
import { useNativeChatFontScale } from './use-native-chat-font-scale'
import { useNativeChatInteractiveSend } from './use-native-chat-interactive-send'
import { useNativeChatLaunchDraftSignal } from './use-native-chat-launch-draft-adoption'
import { useNativeChatLinkActions } from './use-native-chat-link-actions'
import { useNativeChatFilePathCopy } from './native-chat-file-path-copy'
import { isNativeChatTranscriptUnsettled } from './use-native-chat-live-session'
import { useNativeChatMessageQueue } from './use-native-chat-message-queue'
import { useNativeChatQueueBinding } from './use-native-chat-queue-binding'
import { useNativeChatMessageDelivery } from './use-native-chat-message-delivery'
import { NativeChatQueuedMessages } from './NativeChatQueuedMessages'
import { NativeChatQueueBlock } from './NativeChatQueueBlock'
import { useNativeChatOptimisticActions } from './use-native-chat-optimistic-actions'
import { useNativeChatPasteBridge } from './use-native-chat-paste-bridge'
import { useNativeChatPresentationSession } from './use-native-chat-presentation-session'
import { useNativeChatRetainedSession } from './use-native-chat-retained-session'

/** Renders the bridge UI after NativeChatSessionGate resolves its agent session. */
export function NativeChatResolvedView({
  paneKey,
  agent,
  sessionId,
  transcriptPath,
  providerSession,
  managedAgentId,
  startupCwd,
  isVisible,
  isFocusedGroup,
  targetPtyId,
  terminalTabId,
  ownsTabWideLaunchDraft,
  onSwitchToTerminal,
  readTerminalScreen,
  contextMenuActions
}: NativeChatResolvedViewProps): React.JSX.Element {
  // Primitive owner selection (no useShallow): routes the pane's read/subscribe to
  // the remote runtime host for a runtime-owned pane; null keeps the local path.
  const runtimeEnvironmentId = useAppStore((s) =>
    selectNativeChatRuntimeEnvironmentId(s, terminalTabId)
  )
  const keybindings = useAppStore((s) => s.keybindings)
  // Grok resolves its persisted session directory instead of a generic terminal startup directory.
  const providerCwd = agent === 'grok' ? undefined : startupCwd
  const session = useNativeChatRetainedSession(
    {
      paneKey,
      agent,
      sessionId,
      transcriptPath,
      cwd: providerCwd,
      managedAgentId,
      runtimeEnvironmentId,
      enabled: isVisible
    },
    terminalTabId
  )
  const launchPrompt = useAppStore((s) => s.nativeChatLaunchPromptByTabId[terminalTabId] ?? null)
  const clearNativeChatLaunchPrompt = useAppStore((s) => s.clearNativeChatLaunchPrompt)
  const paneLaunchPrompt = launchPrompt?.agent === agent ? launchPrompt : null
  // Launch context prefilled into the TUI input as an unsent draft; the
  // composer adopts it so the GUI view shows the same context as the TUI.
  const launchDraftSignal = useNativeChatLaunchDraftSignal({
    terminalTabId,
    agent,
    messages: session.messages,
    // 'awaiting' counts too: adopting a prefill against a transcript that hasn't
    // flushed would re-offer a prompt the user already submitted.
    transcriptLoading: isNativeChatTranscriptUnsettled(session.readPhase)
  })
  // The live-session merge reconciles hooks with replayable transcript turn
  // boundaries; all working consumers must use that one lifecycle decision.
  const liveWorking = session.status === 'working'
  const useNativeProviderTransport =
    runtimeEnvironmentId === null &&
    providerSession?.id === sessionId &&
    Boolean(window.api?.nativeChat?.send)
  const agentInstanceId =
    agent === 'hermes' ? hermesProfileFromTranscriptPath(transcriptPath) : null
  const queueBinding = useNativeChatQueueBinding({
    agent,
    sessionId,
    agentInstanceId,
    managedAgentId,
    transcriptPath,
    cwd: providerCwd
  })
  const queueState = useNativeChatMessageQueue(useNativeProviderTransport ? queueBinding : null)
  // The agent's in-progress reply preview (hook), shown as a live streaming
  // bubble while it works — before the completed turn flushes to the transcript.
  const hookPreview = useAppStore((s) => s.agentStatusByPaneKey[paneKey]?.lastAssistantMessage)
  // Tool stdout/errors ride the same field for status-card previews; they are not the reply.
  const hookPreviewIsToolOutput = useAppStore(
    (s) => s.agentStatusByPaneKey[paneKey]?.lastAssistantMessageIsToolOutput === true
  )
  // Why: Stop suppression must clear on a newer working epoch even when status
  // never leaves 'working' (interrupt + immediate next turn coalesced).
  const hookWorkingEpoch = useAppStore(
    (s) => s.agentStatusByPaneKey[paneKey]?.stateStartedAt ?? null
  )
  const ptyCanSend = useNativeChatCanSend(targetPtyId)
  const canSend = useNativeProviderTransport || ptyCanSend
  // Reuse the verified composer send path for interactive cards and composer
  // stop (Stop sends ESC, the agent-TUI interrupt key).
  const interactiveSend = useNativeChatInteractiveSend(terminalTabId, paneKey, targetPtyId, agent)
  const [workingInterrupted, setWorkingInterrupted] = useState(false)
  const previousWorkingEpochRef = useRef<number | null>(null)
  // True while a question card owns the input region, so the composer is hidden.
  const [questionActive, setQuestionActive] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<NativeChatComposerHandle>(null)
  // The question card's free-text row; keeps Paste working while the card
  // replaces the composer.
  const questionAnswerInputRef = useRef<HTMLInputElement>(null)
  const fileLinkContext = useNativeChatFileLinkContext(terminalTabId)
  const pasteClipboardIntoComposer = useNativeChatPasteBridge({
    rootRef,
    composerRef,
    questionAnswerInputRef
  })
  useNativeChatComposerRevealFocus({
    rootRef,
    composerRef,
    isVisible,
    isFocusedGroup,
    composerReady: !questionActive && targetPtyId !== null && canSend
  })
  const contextMenu = useNativeChatContextMenu({
    rootRef,
    onSwitchToTerminal,
    splitShortcutLabels: {
      right: formatShortcutLabel('terminal.splitRight', keybindings),
      down: formatShortcutLabel('terminal.splitDown', keybindings)
    },
    actions: {
      onPaste: pasteClipboardIntoComposer,
      ...(contextMenuActions ?? emptyNativeChatContextMenuActions)
    }
  })

  // Optimistic "queued" sends (mobile parity): a composer send is echoed
  // immediately and pruned once its real user turn lands in the transcript, so
  // the message never vanishes between send and transcript catch-up.
  const commandMarkerScope = useMemo(
    () => ({ paneKey, agent, sessionId }),
    [paneKey, agent, sessionId]
  )
  const pendingScope = useMemo(() => ({ paneKey, agent }), [paneKey, agent])
  const [pending, setPending] = useState<NativeChatPendingSend[]>(() =>
    readPendingSendCache(pendingScope)
  )
  // Slash commands aren't chat turns, so they get a small local "Ran /clear"
  // system line instead of a user bubble. Capped + cached per conversation.
  const [commandMarkers, setCommandMarkers] = useState<NativeChatCommandMarker[]>(() =>
    readCommandMarkerCache(commandMarkerScope)
  )
  // Reset the optimistic queue only when the pane/agent changes. A fresh launch
  // often learns its provider session id after the first send; clearing pending
  // on that transition briefly flashes the empty state before the transcript
  // user turn lands.
  useEffect(() => {
    setPending(readPendingSendCache(pendingScope))
    setWorkingInterrupted(false)
  }, [pendingScope])
  // Command markers are session-scoped because slash commands like /clear are
  // local feedback for a specific transcript boundary.
  useEffect(() => {
    setCommandMarkers(readCommandMarkerCache(commandMarkerScope))
    setWorkingInterrupted(false)
  }, [commandMarkerScope])
  // Prune echoes whose real user turn is now in the transcript.
  useEffect(() => {
    setPending((prev) =>
      writePendingSendCache(pendingScope, prunePendingSends(prev, session.messages))
    )
  }, [session.messages, pendingScope])
  useEffect(() => {
    if (!paneLaunchPrompt || !shouldPruneLaunchPrompt(paneLaunchPrompt, session.messages)) {
      return
    }
    clearNativeChatLaunchPrompt(terminalTabId)
  }, [clearNativeChatLaunchPrompt, paneLaunchPrompt, session.messages, terminalTabId])
  const { onOptimisticSend, onOptimisticSendCanceled } = useNativeChatOptimisticActions({
    messages: session.messages,
    pendingScope,
    setWorkingInterrupted,
    setPending
  })
  const onSlashCommand = useCallback(
    (command: string) => {
      setCommandMarkers(appendCommandMarkerCache(commandMarkerScope, command))
    },
    [commandMarkerScope]
  )

  const { sessionWithPending, sessionAfterCommandBoundaries, failedLaunchPromptMessageIds } =
    useNativeChatPresentationSession({
      session,
      launchPrompt: paneLaunchPrompt,
      commandMarkers,
      pending,
      hookPreview,
      liveWorking,
      hookPreviewIsToolOutput
    })
  // Messages that have not settled into the transcript are the person's own bubbles, each
  // with its send status and actions (resend, edit, delete) in place.
  const { sessionWithDelivery, deliveryByMessageId, queued, onDeliveryAction } =
    useNativeChatMessageDelivery({
      binding: useNativeProviderTransport ? queueBinding : null,
      queue: queueState,
      session: sessionWithPending,
      transcript: sessionAfterCommandBoundaries.messages,
      failedLaunchPromptIds: failedLaunchPromptMessageIds,
      turnError: session.turnError,
      composerRef
    })
  // Derive the view state from the pending-augmented session so a send into an
  // otherwise-empty conversation flips to the list (showing the queued bubble)
  // instead of staying on the empty state.
  const viewState = selectNativeChatViewState(sessionWithDelivery)

  const isConversation = viewState.kind === 'ready'
  const activeWorking = liveWorking || queueState.isWorking
  useEffect(() => {
    if (
      shouldClearNativeChatWorkingSuppression({
        working: activeWorking,
        interrupted: workingInterrupted,
        workingEpoch: hookWorkingEpoch,
        previousWorkingEpoch: previousWorkingEpochRef.current
      })
    ) {
      setWorkingInterrupted(false)
    }
    if (activeWorking && hookWorkingEpoch != null) {
      previousWorkingEpochRef.current = hookWorkingEpoch
    }
    if (!activeWorking) {
      previousWorkingEpochRef.current = null
    }
  }, [activeWorking, workingInterrupted, hookWorkingEpoch])
  const isWorking = shouldShowNativeChatWorking({
    isConversation,
    working: activeWorking,
    interrupted: workingInterrupted
  })

  const stopAgent = useCallback(() => {
    setWorkingInterrupted(true)
    // Why: Stop after a submitted turn drops the delayed-write handle once it
    // settles, so cancelPendingSends no longer sees the optimistic id. Clear
    // the echo cache here so a cancelled prompt cannot stick as a ghost bubble.
    setPending(writePendingSendCache(pendingScope, []))
    if (useNativeProviderTransport && sessionId) {
      void window.api.nativeChat.abort(agent, sessionId, {
        ...(managedAgentId ? { managedAgentId } : {}),
        ...(providerCwd ? { cwd: providerCwd } : {}),
        ...(transcriptPath ? { transcriptPath } : {}),
        ...(agentInstanceId ? { agentInstanceId } : {})
      })
      return
    }
    interactiveSend.cancel()
  }, [
    agent,
    agentInstanceId,
    interactiveSend,
    managedAgentId,
    pendingScope,
    sessionId,
    providerCwd,
    transcriptPath,
    useNativeProviderTransport
  ])
  const { onLinkClick, linkActionRequest, closeLinkActions } = useNativeChatLinkActions(
    fileLinkContext,
    rootRef,
    { sessionId, isVisible }
  )
  const onCopyFilePaths = useNativeChatFilePathCopy(fileLinkContext)

  // Chat-only font zoom via Cmd/Ctrl +/-/0, gated to the live conversation so
  // the chord is inert on the loading/empty/error states and elsewhere.
  const fontScale = useNativeChatFontScale(isConversation)

  return (
    <div
      ref={rootRef}
      data-native-chat-root="true"
      data-native-chat-system={agent}
      data-native-chat-session-id={sessionId}
      data-native-chat-working={isWorking ? 'true' : 'false'}
      tabIndex={-1}
      onPointerDownCapture={(event) => {
        if (event.button === 2) {
          contextMenu.onSelectionCapture()
          event.preventDefault()
          event.stopPropagation()
          return
        }
        if (event.button === 0 && shouldFocusNativeChatPaneFromPointerTarget(event.target)) {
          rootRef.current?.focus({ preventScroll: true })
        }
      }}
      onKeyDownCapture={(event) => {
        const splitDirection = event.repeat
          ? null
          : matchNativeChatSplitShortcut(event, getShortcutPlatform(), keybindings)
        if (splitDirection && contextMenuActions) {
          event.preventDefault()
          event.stopPropagation()
          if (splitDirection === 'right') {
            contextMenuActions.onSplitRight()
          } else {
            contextMenuActions.onSplitDown()
          }
          return
        }
        // Backspace/Delete outside an input focuses the composer (like typing)
        // but inserts nothing — let the now-focused field handle the keystroke.
        if (shouldFocusNativeChatComposerFromEditingKey(event)) {
          composerRef.current?.focus()
          return
        }
        if (!shouldRedirectNativeChatTyping(event)) {
          return
        }
        if (!composerRef.current?.insertTypedText(event.key)) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
      }}
      onMouseUpCapture={contextMenu.onSelectionCapture}
      onKeyUpCapture={contextMenu.onSelectionCapture}
      onContextMenuCapture={contextMenu.onContextMenuCapture}
      onCopyCapture={onCopyFilePaths}
      className="flex h-full min-h-0 w-full flex-col bg-background focus:outline-none"
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <NativeChatTranscriptState state={viewState} agent={agent}>
          <NativeChatMessageList
            session={sessionWithDelivery}
            isWorking={isWorking}
            expandSignal={false}
            fontScale={fontScale.scale}
            workingStartedAt={hookWorkingEpoch}
            showTurnStatus
            onLinkClick={onLinkClick}
            allowFileUriLinks={fileLinkContext !== null}
            deliveryByMessageId={deliveryByMessageId}
            onDeliveryAction={onDeliveryAction}
          />
        </NativeChatTranscriptState>
      </div>
      <div data-native-chat-input-area className="flex shrink-0 flex-col">
        {/* Live question/approval card is the bottom input region (mobile parity);
          it carries its own answer input, so it replaces the composer while active.
          It answers with terminal keystrokes, so a Studio-run session leaves its
          questions and approvals to the approval inbox, which answers the provider. */}
        {useNativeProviderTransport ? null : (
          <NativeChatInteractiveCard
            paneKey={paneKey}
            send={interactiveSend}
            canSend={canSend}
            messages={sessionAfterCommandBoundaries.messages}
            transcriptSettled={session.readPhase === 'ready'}
            onShowingQuestionChange={setQuestionActive}
            answerInputRef={questionAnswerInputRef}
          />
        )}
        {/* canSend reflects the mobile presence-lock: the composer shows its guarded
          state instead of racing the mobile driver (R8). */}
        {questionActive ? null : (
          <>
            <NativeChatQueueBlock snapshot={queueState.snapshot} />
            <NativeChatQueuedMessages entries={queued} onAction={onDeliveryAction} />
          </>
        )}
        {questionActive ? null : (
          <NativeChatComposer
            footer={<NativeChatSessionContextUsage session={session} />}
            key={useNativeProviderTransport ? `provider:${agent}:${sessionId}` : paneKey}
            ref={composerRef}
            terminalTabId={terminalTabId}
            paneKey={paneKey}
            targetPtyId={targetPtyId}
            sessionId={sessionId}
            cwd={useNativeProviderTransport ? providerCwd : startupCwd}
            transcriptPath={transcriptPath}
            managedAgentId={managedAgentId}
            agentInstanceId={agentInstanceId}
            useNativeProviderTransport={useNativeProviderTransport}
            agent={agent}
            canSend={canSend}
            isWorking={isWorking}
            onStop={stopAgent}
            onOptimisticSend={onOptimisticSend}
            onOptimisticSendCanceled={onOptimisticSendCanceled}
            onSlashCommand={onSlashCommand}
            readTerminalScreen={readTerminalScreen}
            launchSeed={{ ...launchDraftSignal, ownsTabWideLaunchDraft }}
          />
        )}
      </div>
      {contextMenu.menu}
      <LinkActionPopover request={linkActionRequest} onClose={closeLinkActions} />
    </div>
  )
}
