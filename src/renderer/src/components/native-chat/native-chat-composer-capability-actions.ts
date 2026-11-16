import { useAppStore } from '../../store'
import { translate } from '@/i18n/i18n'

export function nativeChatAttachmentUnavailableReason(
  useNativeProviderTransport: boolean
): string | null {
  return useNativeProviderTransport
    ? translate(
        'components.native-chat.composer.directProviderAttachmentsUnavailable',
        'Direct provider conversations currently accept text only. File and folder attachments are unavailable.'
      )
    : null
}

export function openNativeChatVoiceSettings(): void {
  useAppStore.getState().openSettingsTarget({ pane: 'voice', repoId: null })
  useAppStore.getState().openSettingsPage()
}
