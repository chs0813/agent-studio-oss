import { translate } from '@/i18n/i18n'
import { useEffect, useState } from 'react'
import type { AgentType } from '../../../../shared/agent-status-types'
import type { NativeSessionAttachmentInput } from '../../../../shared/native-session-attachments'

export function nativeChatProviderAttachmentUnavailableReason({
  capability,
  error
}: ReturnType<typeof useNativeChatProviderAttachmentInput>): string | null {
  return (
    error ??
    (capability === null
      ? '正在确认当前 Provider 的附件能力'
      : capability.image === 'none' && capability.file === 'none'
        ? '当前 Provider 不接受附件'
        : null)
  )
}

export function useNativeChatProviderAttachmentInput(
  agent: AgentType,
  enabled: boolean
): { capability: NativeSessionAttachmentInput | null; error: string | null } {
  const [state, setState] = useState<{
    agent: AgentType
    capability: NativeSessionAttachmentInput | null
    error: string | null
  } | null>(null)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let active = true
    void window.api.nativeChat
      .getAttachmentInput(agent)
      .then((capability) => {
        if (active) {
          setState({ agent, capability, error: null })
        }
      })
      .catch(() => {
        if (active) {
          setState({
            agent,
            capability: null,
            error: translate(
              'agentStudio.attachments.capabilityUnknown',
              'Could not determine this provider’s attachment support'
            )
          })
        }
      })
    return () => {
      active = false
    }
  }, [agent, enabled])
  return {
    capability: enabled && state?.agent === agent ? state.capability : null,
    error: enabled && state?.agent === agent ? state.error : null
  }
}
