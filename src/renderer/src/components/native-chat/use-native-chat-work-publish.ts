import { useEffect, useMemo } from 'react'
import { useAppStore } from '@/store'
import { deriveAgentChatChanges } from '../../../../shared/agent-chat-changes'
import { deriveAgentChatWork } from '../../../../shared/agent-chat-work'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { nativeChatTaskListState } from './native-chat-task-list-state'

/** Hands the visible chat's progress, file changes and background work to the right sidebar. */
export function useNativeChatWorkPublish(
  terminalTabId: string | undefined,
  messages: readonly NativeChatMessage[],
  isVisible: boolean
): void {
  const setAgentChatWork = useAppStore((state) => state.setAgentChatWork)
  const items = useMemo(() => deriveAgentChatWork(messages), [messages])
  const tasks = useMemo(() => nativeChatTaskListState(messages).list, [messages])
  const changes = useMemo(() => deriveAgentChatChanges(messages), [messages])
  useEffect(() => {
    if (!isVisible || !terminalTabId) {
      return
    }
    setAgentChatWork({ tabId: terminalTabId, items, tasks, changes })
    return () => {
      // Clear only our own entry; another chat may already have published its own.
      if (useAppStore.getState().agentChatWork?.tabId === terminalTabId) {
        setAgentChatWork(null)
      }
    }
  }, [items, tasks, changes, terminalTabId, isVisible, setAgentChatWork])
}
