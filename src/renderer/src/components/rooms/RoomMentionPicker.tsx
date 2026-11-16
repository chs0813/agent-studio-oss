import { translate } from '@/i18n/i18n'
import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { Command, CommandItem, CommandList } from '@/components/ui/command'
import type { RoomMentionOption } from './room-mention-input'

export type RoomMentionAccessibility = { listId: string; activeId: string | undefined }

export function RoomMentionPicker({
  options,
  activeIndex,
  onSelect,
  onAccessibilityChange
}: {
  options: readonly RoomMentionOption[]
  activeIndex: number
  onSelect: (option: RoomMentionOption) => void
  onAccessibilityChange: Dispatch<SetStateAction<RoomMentionAccessibility | null>>
}) {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!list.current) {
      return
    }
    // cmdk owns generated IDs; link the external textarea to those actual nodes.
    const next = {
      listId: list.current.id,
      activeId: list.current.querySelectorAll('[role="option"]')[activeIndex]?.id
    }
    onAccessibilityChange((current) =>
      current?.listId === next.listId && current?.activeId === next.activeId ? current : next
    )
  }, [options, activeIndex, onAccessibilityChange])

  return (
    <Command
      shouldFilter={false}
      disablePointerSelection
      value={options[activeIndex]?.agentId ?? ''}
      className="absolute bottom-full left-0 z-50 mb-1 h-auto max-w-full rounded-md border shadow-floating"
    >
      <CommandList
        ref={list}
        label={translate('agentStudio.roomV2.mentionList', 'Mention Room members')}
        className="scrollbar-sleek max-h-40"
      >
        {options.length ? (
          options.map((option) => (
            <CommandItem
              key={option.agentId}
              value={option.agentId}
              onMouseDown={(event) => event.preventDefault()}
              onSelect={() => onSelect(option)}
            >
              <span className="truncate">@{option.name}</span>
              <span className="text-xs text-muted-foreground">{option.system}</span>
            </CommandItem>
          ))
        ) : (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            {translate(
              'agentStudio.roomV2.noMentionCandidates',
              'No uniquely named Room members available to mention'
            )}
          </p>
        )}
      </CommandList>
    </Command>
  )
}
