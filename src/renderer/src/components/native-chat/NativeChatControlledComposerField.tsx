import {
  NativeChatComposerField,
  type NativeChatComposerFieldProps
} from './NativeChatComposerField'
import type { useNativeChatComposerControls } from './use-native-chat-composer-controls'

/** Keep terminal-lane controls and native provider controls on one layout. */
export function NativeChatControlledComposerField({
  controls,
  ...props
}: NativeChatComposerFieldProps & {
  controls: ReturnType<typeof useNativeChatComposerControls>
}) {
  return (
    <NativeChatComposerField
      {...props}
      header={controls.header}
      menuActions={controls.menuActions}
      notice={props.notice ?? controls.error}
      sessionOptionsSurface={controls.snapshot ? controls.surface : props.sessionOptionsSurface}
      sessionOptionsSnapshot={controls.snapshot?.options ?? props.sessionOptionsSnapshot}
    />
  )
}
