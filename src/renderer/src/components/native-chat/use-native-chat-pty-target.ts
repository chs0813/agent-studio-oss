import { useCallback } from 'react'
import { getSettingsForAgentTabRuntimeOwner } from '@/lib/agent-paste-draft'
import type { NativeChatResolvedTarget } from './native-chat-composer-target'

export function useNativeChatPtyTarget(terminalTabId: string, targetPtyId: string | null) {
  return useCallback((): NativeChatResolvedTarget | null => {
    if (!targetPtyId) {
      return null
    }
    return { ptyId: targetPtyId, settings: getSettingsForAgentTabRuntimeOwner(terminalTabId) }
  }, [targetPtyId, terminalTabId])
}
