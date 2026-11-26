import { useNativeChatComposerControls } from './use-native-chat-composer-controls'
import { forwardRef, useImperativeHandle, useState } from 'react'
import type { NativeSessionAttachment } from '../../../../shared/native-session-attachments'
import { openNativeChatVoiceSettings } from './native-chat-composer-capability-actions'
import {
  nativeChatComposerSendButtonDisabled,
  nativeChatComposerTransportState
} from './native-chat-composer-send-button-state'
import type {
  NativeChatComposerHandle,
  NativeChatComposerProps
} from './native-chat-composer-types'
import { useNativeChatProviderFileAttachment } from './use-native-chat-provider-file-attachment'
import { NativeChatControlledComposerField } from './NativeChatControlledComposerField'
import { useNativeChatComposerAttachments } from './use-native-chat-composer-attachments'
import { useNativeChatComposerBaseState } from './use-native-chat-composer-base-state'
import { useNativeChatComposerKeyDown } from './use-native-chat-composer-keydown'
import { useNativeChatComposerPaste } from './use-native-chat-composer-paste'
import { useNativeChatComposerPicker } from './use-native-chat-composer-picker'
import { useNativeChatComposerSendRoutes } from './use-native-chat-composer-send-routes'
import { useNativeChatDictationActions } from './use-native-chat-dictation-actions'
import { useNativeChatCaretSync, useNativeChatDraftChange } from './use-native-chat-draft-change'
import { useNativeChatExternalAttachments } from './use-native-chat-external-attachments'
import { useNativeChatFileAttachmentActions } from './use-native-chat-file-attachment-actions'
import {
  useNativeChatProviderAttachmentInput,
  nativeChatProviderAttachmentUnavailableReason
} from './use-native-chat-provider-attachment-input'
import { useNativeChatPtyTarget } from './use-native-chat-pty-target'
import { useNativeChatTypedInsertion } from './use-native-chat-typed-insertion'

export type {
  NativeChatComposerHandle,
  NativeChatComposerProps
} from './native-chat-composer-types'

/**
 * Rich native input for the chat view. Sends prompts into the running agent
 * through the same verified runtime path as typed input (KTD4), so the agent
 * cannot distinguish native input from keystrokes. Enter sends; Shift+Enter
 * inserts a newline; multi-line is bracketed-paste wrapped; Esc interrupts.
 * Slash-command and `@file` autocomplete are agent-aware; image paste persists a
 * temp file and injects the agent-appropriate path (or reports unsupported).
 */
const NativeChatComposerPane = forwardRef<NativeChatComposerHandle, NativeChatComposerProps>(
  function NativeChatComposerPane(
    {
      footer,
      terminalTabId,
      paneKey,
      targetPtyId,
      sessionId,
      cwd,
      transcriptPath,
      managedAgentId,
      agentInstanceId,
      useNativeProviderTransport = false,
      agent,
      canSend = true,
      isWorking = false,
      onStop,
      onOptimisticSend,
      onOptimisticSendCanceled,
      onSlashCommand,
      readTerminalScreen,
      launchSeed
    },
    ref
  ): React.JSX.Element {
    const {
      draft,
      setDraft,
      caret,
      setCaret,
      attachmentUnavailableReason: legacyAttachmentUnavailableReason,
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
    } = useNativeChatComposerBaseState({
      agent,
      paneKey,
      terminalTabId,
      targetPtyId,
      launchSeed,
      onOptimisticSendCanceled,
      useNativeProviderTransport
    })
    const providerAttachments = useNativeChatProviderAttachmentInput(
      agent,
      useNativeProviderTransport
    )
    const [providerFiles, setProviderFiles] = useState<
      Extract<NativeSessionAttachment, { kind: 'file' | 'directory' }>[]
    >([])
    const [pendingProviderFiles, setPendingProviderFiles] = useState(0)
    const attachmentUnavailableReason = useNativeProviderTransport
      ? nativeChatProviderAttachmentUnavailableReason(providerAttachments)
      : legacyAttachmentUnavailableReason

    const picker = useNativeChatComposerPicker({
      agent,
      terminalTabId,
      draftScopeKey: paneKey,
      draft,
      caret,
      textareaRef,
      setDraft,
      setCaret,
      setActiveSuggestion
    })
    const {
      autocomplete,
      classifySend,
      clearSkillOrigin,
      completeItem,
      dismiss,
      handleDraftOrCaretChange
    } = picker

    // Resolve the live ptyId for this chat leaf; runtime owner settings route
    // local vs remote (SSH) sends.
    const resolveTarget = useNativeChatPtyTarget(terminalTabId, targetPtyId)

    const [hasPty, disabled] = nativeChatComposerTransportState(
      useNativeProviderTransport,
      canSend,
      targetPtyId
    )
    const attachmentDisabled = disabled || Boolean(attachmentUnavailableReason)

    const syncCaret = useNativeChatCaretSync(setCaret)

    const attachments = useNativeChatComposerAttachments({
      attachmentScopeKey: paneKey,
      allowWithoutTarget: useNativeProviderTransport,
      caret,
      disabled: attachmentDisabled,
      isComposing: imeEnterGesture.isComposing,
      resolveTarget,
      textareaRef,
      setCaret,
      setDraft,
      setNotice
    })
    const {
      imageAttachments,
      attachResolvedPaths,
      clearImageAttachments,
      removeImageAttachment,
      beginPendingImageAttachment,
      resolvePendingImageAttachment,
      dropPendingImageAttachment
    } = attachments
    // A pasted image has no agent-readable path until its save lands; sending
    // mid-save would ship the message without the image the chip promises.
    const hasPendingAttachment =
      imageAttachments.some((attachment) => attachment.pending) || pendingProviderFiles > 0
    const sendButtonDisabled = nativeChatComposerSendButtonDisabled({
      isWorking,
      hasPty,
      canStop: Boolean(onStop),
      disabled,
      hasPendingAttachment,
      hasDraft: draft.trim() !== '',
      hasAttachment: imageAttachments.length + providerFiles.length > 0
    })

    const { insertTypedText, replaceDraft, focus } = useNativeChatTypedInsertion({
      textareaRef,
      caret,
      draft,
      setDraft,
      setCaret,
      setHistory,
      setActiveSuggestion
    })

    const attachProviderPaths = useNativeChatProviderFileAttachment({
      useNativeProviderTransport,
      capability: providerAttachments.capability,
      attachResolvedPaths,
      setNotice,
      setProviderFiles,
      setPendingProviderFiles
    })
    const { attachExternalPaths, resolveAttachmentOwner } = useNativeChatExternalAttachments({
      terminalTabId,
      localProviderTransport: useNativeProviderTransport,
      disabled: attachmentDisabled,
      attachResolvedPaths: attachProviderPaths,
      setNotice
    })

    const { handlePaste, pasteFromClipboard } = useNativeChatComposerPaste({
      agent,
      disabled,
      imageAttachmentDisabled:
        useNativeProviderTransport && providerAttachments.capability?.image !== 'provider_content',
      providerImageAttachmentEnabled:
        useNativeProviderTransport && providerAttachments.capability?.image === 'provider_content',
      caret,
      resolveAttachmentOwner,
      attachResolvedPaths: attachProviderPaths,
      beginPendingImageAttachment,
      resolvePendingImageAttachment,
      dropPendingImageAttachment,
      insertTypedText,
      setCaret,
      setNotice
    })

    useImperativeHandle(
      ref,
      () => ({
        focus,
        insertTypedText,
        replaceDraft,
        handlePasteEvent: handlePaste,
        pasteFromClipboard
      }),
      [focus, insertTypedText, replaceDraft, handlePaste, pasteFromClipboard]
    )
    const { pickAttachment, pickDirectory } = useNativeChatFileAttachmentActions(
      paneKey,
      attachExternalPaths
    )
    const { toggleDictation, startHoldDictation, stopHoldDictation } =
      useNativeChatDictationActions({ textareaRef, setDictationPressed })
    const { providerSend, send, interrupt, dispatchPickerCommand } =
      useNativeChatComposerSendRoutes({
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
      })
    const handleKeyDown = useNativeChatComposerKeyDown({
      autocomplete,
      activeSuggestion,
      draft,
      history,
      isComposing: imeEnterGesture.isComposing,
      completePickerItem: completeItem,
      dispatchPickerCommand,
      dismissPicker: dismiss,
      interrupt,
      send,
      setActiveSuggestion,
      setDraft,
      setCaret,
      setHistory
    })

    const handleDraftChange = useNativeChatDraftChange({
      setDraft,
      setHistory,
      syncCaret,
      handleDraftOrCaretChange,
      setActiveSuggestion
    })

    const providerControls = useNativeChatComposerControls({
      terminalTabId,
      agent,
      sessionId,
      managedAgentId,
      agentInstanceId,
      cwd,
      transcriptPath,
      useNativeProviderTransport,
      reportError: setNotice,
      insertCommand: (name) => {
        setDraft((current) => `/${name} ${current}`)
        setCaret(name.length + 2)
        focus()
      }
    })
    return (
      <NativeChatControlledComposerField
        controls={providerControls}
        footer={footer}
        composerScopeKey={paneKey}
        textareaRef={textareaRef}
        draft={draft}
        disabled={disabled}
        hasPty={hasPty}
        canSend={canSend}
        autocomplete={autocomplete}
        activeSuggestion={activeSuggestion}
        notice={notice}
        imageAttachments={imageAttachments}
        fileAttachments={useNativeProviderTransport ? providerFiles : []}
        fileDeliveryMode={providerAttachments.capability?.file}
        onRemoveFileAttachment={(path) =>
          setProviderFiles((current) => current.filter((item) => item.path !== path))
        }
        sendButtonDisabled={providerSend.sending && !isWorking ? !onStop : sendButtonDisabled}
        isWorking={isWorking || providerSend.sending}
        attachDisabled={attachmentDisabled}
        attachmentUnavailableReason={attachmentUnavailableReason}
        dictationDisabled={dictationDisabled}
        isDictating={isDictating}
        isDictationHoldMode={voiceSettings?.dictationMode === 'hold'}
        imeEnterGesture={imeEnterGesture}
        onDraftChange={handleDraftChange}
        onTextareaSelect={(element) => {
          syncCaret(element)
          handleDraftOrCaretChange(element.value, element.selectionStart ?? element.value.length)
          setActiveSuggestion(0)
        }}
        onKeyDown={handleKeyDown}
        onImeSettled={(element) => {
          if (element.value !== draft) {
            handleDraftChange(element.value, element)
          }
          attachments.flushPendingAttachments()
        }}
        onPaste={handlePaste}
        pickerListboxId={picker.listboxId}
        onChoosePickerItem={completeItem}
        onRetrySkills={picker.retrySkills}
        onAcceptMention={picker.onAcceptMention}
        onRemoveImageAttachment={(id) => removeImageAttachment(id)}
        onAttach={pickAttachment}
        onAttachDirectory={pickDirectory}
        onOpenVoiceSettings={openNativeChatVoiceSettings}
        onDictationToggle={toggleDictation}
        onDictationHoldStart={startHoldDictation}
        onDictationHoldEnd={stopHoldDictation}
        onSend={send}
        onStop={interrupt}
      />
    )
  }
)

export const NativeChatComposer = forwardRef<NativeChatComposerHandle, NativeChatComposerProps>(
  function NativeChatComposer(props, ref): React.JSX.Element {
    return <NativeChatComposerPane key={props.paneKey} {...props} ref={ref} />
  }
)
