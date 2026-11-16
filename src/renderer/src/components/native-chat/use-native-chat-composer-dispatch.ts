import { useCallback } from 'react'
import { sendRuntimePtyInput } from '@/runtime/runtime-terminal-inspection'
import type { NativeChatComposerImageAttachment } from './NativeChatComposerField'
import type { NativeChatResolvedTarget } from './native-chat-composer-target'

const ESC = '\x1b'

export function useNativeChatComposerDispatch(args: {
  draft: string
  imageAttachments: readonly NativeChatComposerImageAttachment[]
  disabled: boolean
  hasPendingAttachment: boolean
  useNativeProviderTransport: boolean
  sendProvider: () => void
  sendPty: () => void
  cancelPendingSends: () => void
  working: boolean
  onStop?: () => void
  resolveTarget: () => NativeChatResolvedTarget | null
}) {
  const send = useCallback(() => {
    if (args.hasPendingAttachment) {
      return
    }
    if (args.useNativeProviderTransport) {
      args.sendProvider()
    } else {
      args.sendPty()
    }
  }, [args])
  const interrupt = useCallback(() => {
    args.cancelPendingSends()
    if (args.working && args.onStop) {
      args.onStop()
      return
    }
    const target = args.resolveTarget()
    if (target) {
      sendRuntimePtyInput(target.settings, target.ptyId, ESC)
    }
  }, [args])
  return { send, interrupt }
}
