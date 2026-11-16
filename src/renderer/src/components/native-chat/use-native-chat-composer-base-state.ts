import { useState } from 'react'
import { useAppStore } from '../../store'
import { EMPTY_HISTORY, type HistoryState } from './native-chat-composer-state'
import { useNativeChatDraft } from './use-native-chat-draft'
import { useNativeChatLaunchDraftAdoption } from './use-native-chat-launch-draft-adoption'
import { useImeEnterGestureOwnership } from '@/lib/ime-composition-keyboard-event'
import { useNativeChatComposerAppMenuSelection } from './use-native-chat-composer-app-menu-selection'
import { useNativeChatSendLifecycle } from './use-native-chat-send-lifecycle'
import type { NativeChatComposerProps } from './native-chat-composer-types'
import { nativeChatAttachmentUnavailableReason } from './native-chat-composer-capability-actions'

export function useNativeChatComposerBaseState(
  args: Pick<
    NativeChatComposerProps,
    | 'agent'
    | 'paneKey'
    | 'terminalTabId'
    | 'targetPtyId'
    | 'launchSeed'
    | 'onOptimisticSendCanceled'
    | 'useNativeProviderTransport'
  >
) {
  const { draft, setDraft } = useNativeChatDraft(args.paneKey)
  const [caret, setCaret] = useState(draft.length)
  useNativeChatLaunchDraftAdoption({
    terminalTabId: args.terminalTabId,
    agent: args.agent,
    launchDraft: args.launchSeed?.launchDraft,
    launchDraftResolved: args.launchSeed?.launchDraftResolved === true,
    ownsTabWideLaunchDraft: args.launchSeed?.ownsTabWideLaunchDraft === true,
    draft,
    setDraft,
    setCaret
  })
  const [history, setHistory] = useState<HistoryState>(EMPTY_HISTORY)
  const [activeSuggestion, setActiveSuggestion] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [dictationPressed, setDictationPressed] = useState(false)
  const imeEnterGesture = useImeEnterGestureOwnership()
  const { textareaRef } = useNativeChatComposerAppMenuSelection(imeEnterGesture.isComposing)
  const { cancelPendingSends, trackPendingSend } = useNativeChatSendLifecycle(
    args.terminalTabId,
    args.targetPtyId,
    args.onOptimisticSendCanceled
  )
  const dictationState = useAppStore((store) => store.dictationState)
  const voiceSettings = useAppStore((store) => store.settings?.voice)
  const dictationDisabled = voiceSettings?.enabled !== true || !voiceSettings.sttModel
  const isDictating =
    dictationPressed ||
    dictationState === 'starting' ||
    dictationState === 'listening' ||
    dictationState === 'stopping'

  return {
    draft,
    setDraft,
    caret,
    setCaret,
    attachmentUnavailableReason: nativeChatAttachmentUnavailableReason(
      args.useNativeProviderTransport === true
    ),
    history,
    setHistory,
    activeSuggestion,
    setActiveSuggestion,
    notice,
    setNotice,
    setDictationPressed,
    imeEnterGesture,
    textareaRef,
    cancelPendingSends,
    trackPendingSend,
    voiceSettings,
    dictationDisabled,
    isDictating
  }
}
