import type { NativeSessionAttachment } from '../../../../shared/native-session-attachments'
import type { NativeChatComposerProps } from './native-chat-composer-types'
import type { useNativeChatComposerAttachments } from './use-native-chat-composer-attachments'
import type { useNativeChatComposerBaseState } from './use-native-chat-composer-base-state'
import { useNativeChatComposerDispatch } from './use-native-chat-composer-dispatch'
import type { useNativeChatComposerPicker } from './use-native-chat-composer-picker'
import { useNativeChatPickerCommandDispatch } from './use-native-chat-picker-command-dispatch'
import { useNativeChatProviderComposerSend } from './use-native-chat-provider-composer-send'
import { useNativeChatPtyComposerSend } from './use-native-chat-pty-composer-send'
import type { useNativeChatPtyTarget } from './use-native-chat-pty-target'

type Base = ReturnType<typeof useNativeChatComposerBaseState>
type Attachments = ReturnType<typeof useNativeChatComposerAttachments>
type Picker = ReturnType<typeof useNativeChatComposerPicker>
type Input = Pick<
  NativeChatComposerProps,
  | 'agent'
  | 'sessionId'
  | 'managedAgentId'
  | 'agentInstanceId'
  | 'cwd'
  | 'transcriptPath'
  | 'terminalTabId'
  | 'onOptimisticSend'
  | 'onOptimisticSendCanceled'
  | 'onSlashCommand'
  | 'readTerminalScreen'
  | 'launchSeed'
  | 'onStop'
> &
  Pick<
    Base,
    | 'draft'
    | 'setHistory'
    | 'setDraft'
    | 'setCaret'
    | 'setNotice'
    | 'setActiveSuggestion'
    | 'trackPendingSend'
    | 'cancelPendingSends'
  > &
  Pick<Attachments, 'imageAttachments' | 'clearImageAttachments'> &
  Pick<Picker, 'classifySend' | 'clearSkillOrigin'> & {
    disabled: boolean
    hasPendingAttachment: boolean
    useNativeProviderTransport: boolean
    isWorking: boolean
    resolveTarget: ReturnType<typeof useNativeChatPtyTarget>
    providerFiles: Extract<NativeSessionAttachment, { kind: 'file' | 'directory' }>[]
    setProviderFiles: (
      files: Extract<NativeSessionAttachment, { kind: 'file' | 'directory' }>[]
    ) => void
  }

export function useNativeChatComposerSendRoutes({
  agent,
  sessionId,
  managedAgentId,
  agentInstanceId,
  cwd,
  transcriptPath,
  terminalTabId,
  onOptimisticSend,
  onOptimisticSendCanceled,
  onSlashCommand,
  readTerminalScreen,
  launchSeed,
  onStop,
  draft,
  setHistory,
  setDraft,
  setCaret,
  setNotice,
  setActiveSuggestion,
  trackPendingSend,
  cancelPendingSends,
  imageAttachments,
  clearImageAttachments,
  classifySend,
  clearSkillOrigin,
  disabled,
  hasPendingAttachment,
  useNativeProviderTransport,
  isWorking,
  resolveTarget,
  providerFiles,
  setProviderFiles
}: Input) {
  const providerSend = useNativeChatProviderComposerSend({
    enabled: useNativeProviderTransport,
    agent,
    sessionId,
    managedAgentId,
    agentInstanceId,
    cwd,
    transcriptPath,
    terminalTabId,
    draft,
    attachmentCount: imageAttachments.length + providerFiles.length,
    imageAttachments,
    fileAttachments: providerFiles,
    onAttachmentsAccepted: () => {
      clearImageAttachments()
      setProviderFiles([])
    },
    onOptimisticSend,
    onOptimisticSendCanceled,
    setDraft,
    setCaret,
    setHistory,
    setNotice,
    clearSkillOrigin
  })

  const sendPty = useNativeChatPtyComposerSend({
    agent,
    draft,
    imageAttachments,
    disabled,
    launchDraft: launchSeed?.launchDraft,
    launchDraftResolved: launchSeed?.launchDraftResolved === true,
    readTerminalScreen,
    resolveTarget,
    classifySend,
    onOptimisticSend,
    onSlashCommand,
    terminalTabId,
    trackPendingSend,
    setHistory,
    setDraft,
    setCaret,
    clearSkillOrigin,
    clearImageAttachments,
    setNotice
  })
  const { send, interrupt } = useNativeChatComposerDispatch({
    draft,
    imageAttachments,
    disabled,
    hasPendingAttachment,
    useNativeProviderTransport,
    sendProvider: providerSend.send,
    sendPty,
    cancelPendingSends,
    working: isWorking || providerSend.sending,
    onStop,
    resolveTarget
  })

  const dispatchPickerCommand = useNativeChatPickerCommandDispatch({
    agent,
    disabled,
    resolveTarget,
    onSlashCommand,
    trackPendingSend,
    setHistory,
    setDraft,
    setCaret,
    setActiveSuggestion,
    clearSkillOrigin,
    clearImageAttachments,
    setNotice
  })

  return {
    providerSend,
    send,
    interrupt,
    dispatchPickerCommand
  }
}
