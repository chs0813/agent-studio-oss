import { useEffect, useRef } from 'react'
import type { AgentStatusState, AgentType } from '../../../../shared/agent-status-types'
import type {
  NativeChatSessionStatus,
  NativeChatTurnLifecycleState
} from '../../../../shared/native-chat-types'
import { useAppStore } from '../../store'
import {
  NATIVE_CHAT_PENDING_TURN_KEY,
  nativeChatPaneTurnKey,
  resolveNativeChatPaneActivityTransition
} from './native-chat-pane-activity'

/** Bridges structured provider lifecycle into the existing pane activity store. */
export type UseNativeChatPaneActivityArgs = {
  enabled: boolean
  paneKey: string
  terminalTabId: string
  agent: AgentType
  sessionStatus: NativeChatSessionStatus
  lifecycleState: NativeChatTurnLifecycleState | null
  lifecycleTurnId: string | null
  existingState: AgentStatusState | null
  existingTurnId: string | null
}

export function useNativeChatPaneActivity(args: UseNativeChatPaneActivityArgs): void {
  const {
    enabled,
    paneKey,
    terminalTabId,
    agent,
    sessionStatus,
    lifecycleState,
    lifecycleTurnId,
    existingState,
    existingTurnId
  } = args
  const setAgentStatus = useAppStore((state) => state.setAgentStatus)
  const markAgentCompletionPaneUnread = useAppStore((state) => state.markAgentCompletionPaneUnread)
  const identity = `${paneKey}\u0000${terminalTabId}\u0000${agent}`
  const previousRef = useRef({
    identity,
    paneKey,
    terminalTabId,
    agent,
    state: existingState,
    turnId: existingTurnId
  })

  useEffect(() => {
    const previous = previousRef.current
    const previousWasActive =
      previous.state === 'working' || previous.state === 'waiting' || previous.state === 'blocked'
    if (previous.identity !== identity && previousWasActive) {
      setAgentStatus(
        previous.paneKey,
        {
          state: 'done',
          prompt: '',
          agentType: previous.agent,
          promptInteractionKey: previous.turnId ?? undefined
        },
        undefined,
        undefined,
        { tabId: previous.terminalTabId }
      )
    }

    const transition = resolveNativeChatPaneActivityTransition({
      enabled,
      isWorking: sessionStatus === 'working' || lifecycleState === 'working',
      existingState,
      existingTurnId,
      lifecycleState,
      lifecycleTurnId,
      hasTerminalError: sessionStatus === 'error'
    })
    const interactionKey =
      transition.status === 'working'
        ? lifecycleState === 'working' && lifecycleTurnId
          ? nativeChatPaneTurnKey(lifecycleTurnId)
          : NATIVE_CHAT_PENDING_TURN_KEY
        : lifecycleTurnId
          ? nativeChatPaneTurnKey(lifecycleTurnId)
          : (existingTurnId ?? undefined)
    previousRef.current = {
      identity,
      paneKey,
      terminalTabId,
      agent,
      state: transition.status ?? existingState,
      turnId: transition.status ? (interactionKey ?? null) : existingTurnId
    }

    const projectionAlreadyCurrent =
      transition.status !== null &&
      existingState === transition.status &&
      existingTurnId === (interactionKey ?? null)
    // Why: this Effect writes into the same external-store snapshot it observes;
    // a semantic no-op must not notify React even if a provider frame is partial.
    if (transition.status && !projectionAlreadyCurrent) {
      setAgentStatus(
        paneKey,
        {
          state: transition.status,
          prompt: '',
          agentType: agent,
          interrupted: lifecycleState === 'interrupted',
          promptInteractionKey: interactionKey
        },
        undefined,
        undefined,
        { tabId: terminalTabId }
      )
    }
    if (transition.markUnread) {
      markAgentCompletionPaneUnread(paneKey)
    }
  }, [
    agent,
    enabled,
    existingState,
    existingTurnId,
    identity,
    lifecycleState,
    lifecycleTurnId,
    markAgentCompletionPaneUnread,
    paneKey,
    sessionStatus,
    setAgentStatus,
    terminalTabId
  ])
}
