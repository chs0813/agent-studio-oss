import {
  NativeChatComposerAddMenu,
  type NativeChatComposerMenuActions
} from './NativeChatComposerAddMenu'
import {
  NativeChatPermissionPicker,
  isNativeChatPermissionOption
} from './NativeChatPermissionPicker'
import { useState, type ReactNode } from 'react'
import { ArrowUp, Mic, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { translate } from '@/i18n/i18n'
import {
  isNativeChatModelOption,
  type SessionOptionDescriptor,
  type SessionOptionsSurface
} from '../../../../shared/native-chat-session-options'
import { NativeChatSessionOptionPickers } from './NativeChatSessionOptionPickers'
import type { NativeChatOptionPickerRequest } from './native-chat-composer-types'

export type NativeChatComposerActionsProps = {
  menuActions?: NativeChatComposerMenuActions
  attachDisabled: boolean
  attachmentUnavailableReason?: string | null
  dictationDisabled: boolean
  sendDisabled: boolean
  isWorking: boolean
  isDictating: boolean
  isDictationHoldMode: boolean
  onAttach: () => void
  onAttachDirectory?: () => void
  onOpenVoiceSettings: () => void
  onDictationToggle: () => void
  onDictationHoldStart: () => void
  onDictationHoldEnd: () => void
  onSend: () => void
  onStop?: () => void
  sessionOptionsSurface: SessionOptionsSurface | null
  sessionOptionsSnapshot: SessionOptionDescriptor[]
  sessionOptionsPickerRequest?: NativeChatOptionPickerRequest | null
  /** Token and context status, kept on the same row as the model controls. */
  status?: ReactNode
}

export function NativeChatComposerActions({
  menuActions,
  attachDisabled,
  attachmentUnavailableReason,
  dictationDisabled,
  sendDisabled,
  isWorking,
  isDictating,
  isDictationHoldMode,
  onAttach,
  onAttachDirectory,
  onOpenVoiceSettings,
  onDictationToggle,
  onDictationHoldStart,
  onDictationHoldEnd,
  onSend,
  onStop,
  sessionOptionsSurface,
  sessionOptionsSnapshot,
  sessionOptionsPickerRequest,
  status
}: NativeChatComposerActionsProps): React.JSX.Element {
  const [modelRequest, setModelRequest] = useState(0)
  const visibleOptions = sessionOptionsSnapshot.filter(
    (option) => !isNativeChatPermissionOption(option)
  )
  const modelOption = visibleOptions.find(isNativeChatModelOption)
  const handleCriticalAction = (event: React.MouseEvent<HTMLButtonElement>): void => {
    // A double-click commonly lands after the first send has started and the button has
    // changed to Stop; ignore the second click instead of cancelling the new turn.
    if (event.detail > 1) {
      return
    }
    if (isWorking) {
      onStop?.()
    } else {
      onSend()
    }
  }
  const dictationLabel = dictationDisabled
    ? translate(
        'components.native-chat.composer.configureDictation',
        'Set up speech-to-text dictation'
      )
    : isDictating
      ? translate('components.native-chat.composer.stopDictation', 'Stop dictation')
      : translate(
          'components.native-chat.composer.startDictation',
          'Start speech-to-text dictation'
        )
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <div className="flex min-w-0 items-center gap-0.5">
        <NativeChatComposerAddMenu
          attachDisabled={attachDisabled}
          attachmentUnavailableReason={attachmentUnavailableReason}
          onAttach={onAttach}
          onAttachDirectory={onAttachDirectory}
          onOpenVoiceSettings={onOpenVoiceSettings}
          isWorking={isWorking}
          menuActions={menuActions}
          onOpenModel={modelOption ? () => setModelRequest((value) => value + 1) : undefined}
        />
        <NativeChatPermissionPicker
          surface={sessionOptionsSurface}
          snapshot={sessionOptionsSnapshot}
          isWorking={isWorking}
        />
      </div>
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
        {status}
        {/* Why: keep session controls beside the actions they affect; the
        model trigger is ordered last so it sits directly next to dictation. */}
        <NativeChatSessionOptionPickers
          surface={sessionOptionsSurface}
          snapshot={visibleOptions}
          isWorking={isWorking}
          pickerRequest={
            modelRequest && modelOption
              ? { id: modelOption.id, sequence: modelRequest }
              : sessionOptionsPickerRequest
          }
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant={isDictating ? 'secondary' : 'ghost'}
              size="icon-sm"
              aria-label={dictationLabel}
              onClick={
                dictationDisabled
                  ? onOpenVoiceSettings
                  : isDictationHoldMode
                    ? undefined
                    : onDictationToggle
              }
              onPointerDown={(event) => {
                if (!isDictationHoldMode || dictationDisabled) {
                  return
                }
                event.preventDefault()
                onDictationHoldStart()
              }}
              onPointerUp={() => {
                if (isDictationHoldMode && !dictationDisabled) {
                  onDictationHoldEnd()
                }
              }}
              onPointerCancel={() => {
                if (isDictationHoldMode && !dictationDisabled) {
                  onDictationHoldEnd()
                }
              }}
              onPointerLeave={(event) => {
                if (isDictationHoldMode && event.buttons === 1 && !dictationDisabled) {
                  onDictationHoldEnd()
                }
              }}
              className="shrink-0 rounded-full pointer-coarse:size-11"
            >
              {isDictating ? (
                <Square className="size-3.5 fill-current" />
              ) : (
                <Mic className="size-4" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {dictationLabel}
          </TooltipContent>
        </Tooltip>
        <Button
          type="button"
          data-native-chat-critical-action={isWorking ? 'stop' : undefined}
          aria-label={
            isWorking
              ? translate('components.native-chat.stop', 'Stop the agent')
              : translate('components.native-chat.composer.send', 'Send')
          }
          disabled={sendDisabled}
          onClick={handleCriticalAction}
          variant={isWorking ? 'secondary' : 'default'}
          size="icon"
          className="size-8 rounded-full pointer-coarse:size-10"
        >
          {isWorking ? (
            <Square className="size-3.5 fill-current" />
          ) : (
            <ArrowUp className="size-4" />
          )}
        </Button>
      </div>
    </div>
  )
}
