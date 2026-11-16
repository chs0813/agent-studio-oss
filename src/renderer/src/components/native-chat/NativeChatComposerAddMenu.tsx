import { File, Folder, Plus, Settings2, Terminal, AudioLines } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import type { SlashCommandSuggestion } from '../../../../shared/native-chat-slash-commands'

export type NativeChatComposerMenuActions = {
  commands: readonly SlashCommandSuggestion[]
  onCommand: (name: string) => void
}

export function NativeChatComposerAddMenu(props: {
  attachDisabled: boolean
  attachmentUnavailableReason?: string | null
  onAttach: () => void
  onAttachDirectory?: () => void
  onOpenVoiceSettings: () => void
  onOpenModel?: () => void
  isWorking: boolean
  menuActions?: NativeChatComposerMenuActions
}): React.JSX.Element {
  const unavailable = props.attachDisabled || Boolean(props.attachmentUnavailableReason)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={translate('components.native-chat.composer.add', 'Add')}
          className="pointer-coarse:size-11"
        >
          <Plus className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        className="max-h-80 w-72 overflow-y-auto scrollbar-sleek"
      >
        <DropdownMenuItem disabled={unavailable} onSelect={props.onAttach}>
          <File />
          {translate('components.native-chat.composer.attachFile', 'File')}
        </DropdownMenuItem>
        {props.onAttachDirectory ? (
          <DropdownMenuItem disabled={unavailable} onSelect={props.onAttachDirectory}>
            <Folder />
            {translate('components.native-chat.composer.attachFolder', 'Folder')}
          </DropdownMenuItem>
        ) : null}
        {props.attachmentUnavailableReason ? (
          <DropdownMenuLabel className="whitespace-normal text-xs font-normal text-muted-foreground">
            {props.attachmentUnavailableReason}
          </DropdownMenuLabel>
        ) : null}
        {props.menuActions?.commands.map((command) => (
          <DropdownMenuItem
            key={command.name}
            disabled={props.isWorking}
            onSelect={() => props.menuActions?.onCommand(command.name)}
          >
            <Terminal />
            <span className="min-w-0">
              <span className="block">/{command.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {command.description}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
        {props.onOpenModel ? (
          <DropdownMenuItem disabled={props.isWorking} onSelect={props.onOpenModel}>
            <Settings2 />
            {translate('components.native-chat.composer.model', 'Model')}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={props.onOpenVoiceSettings}>
          <AudioLines />
          {translate('agentStudio.composer.voiceSettings', 'Voice settings')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
