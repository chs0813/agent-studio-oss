import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem
} from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import {
  isNativeChatModelOption,
  type SessionOptionDescriptor,
  type SessionOptionValue
} from '../../../../shared/native-chat-session-options'
import { nativeChatSessionChoiceLabel } from './native-chat-session-option-labels'
import { useNativeChatUnavailableModels } from './native-chat-unavailable-models'

export function NativeChatSessionOptionChoices({
  descriptor,
  pending,
  setValue
}: {
  descriptor: SessionOptionDescriptor
  pending: boolean
  setValue(value: SessionOptionValue): void
}) {
  const [search, setSearch] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(new Set())
  const unavailable = useNativeChatUnavailableModels()
  const isModel = isNativeChatModelOption(descriptor)
  if (descriptor.kind.type !== 'select') {
    return null
  }
  const choices = descriptor.kind.choices.filter((choice) =>
    `${choice.label} ${choice.value} ${choice.group ?? ''}`
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase())
  )
  const groups = Map.groupBy(choices, (choice) => choice.group ?? '')
  return (
    <>
      {isModel ? (
        <input
          aria-label={translate('agentStudio.composer.searchModels', 'Search models')}
          placeholder={translate('agentStudio.composer.searchModels', 'Search models')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key !== 'Escape' &&
              event.key !== 'ArrowDown' &&
              event.key !== 'ArrowUp' &&
              event.key !== 'Tab'
            ) {
              event.stopPropagation()
            }
          }}
          className="mb-1 w-full border-b border-border bg-transparent px-2 py-2 text-sm outline-none"
        />
      ) : null}
      <div className="max-h-72 overflow-x-hidden overflow-y-auto scrollbar-sleek">
        <DropdownMenuRadioGroup value={descriptor.kind.currentValue} onValueChange={setValue}>
          {[...groups].flatMap(([group, entries]) => [
            ...(group
              ? [
                  <DropdownMenuLabel
                    key={`group:${group}`}
                    className="px-1 py-0.5 text-xs text-muted-foreground"
                  >
                    <button
                      type="button"
                      aria-label={group}
                      aria-expanded={!collapsedGroups.has(group)}
                      onClick={() => {
                        setCollapsedGroups((current) => {
                          const next = new Set(current)
                          if (next.has(group)) {
                            next.delete(group)
                          } else {
                            next.add(group)
                          }
                          return next
                        })
                      }}
                      className="flex w-full items-center gap-1 rounded-sm px-1 py-1 text-left hover:bg-accent"
                    >
                      {collapsedGroups.has(group) ? (
                        <ChevronRight className="size-3.5" />
                      ) : (
                        <ChevronDown className="size-3.5" />
                      )}
                      <span className="min-w-0 truncate">{group}</span>
                    </button>
                  </DropdownMenuLabel>
                ]
              : []),
            ...(search || !collapsedGroups.has(group)
              ? entries.map((choice) => (
                  <DropdownMenuRadioItem
                    key={choice.value}
                    value={choice.value}
                    disabled={!descriptor.settable || pending}
                  >
                    <div className="min-w-0 max-w-full py-0.5">
                      <div className="break-words">
                        {nativeChatSessionChoiceLabel(choice)}
                        {isModel && unavailable.has(choice.value) ? (
                          <span className="ml-1 text-xs font-normal text-destructive/90">
                            {translate(
                              'agentStudio.composer.modelUnavailableMark',
                              '（当前账号不可用）'
                            )}
                          </span>
                        ) : null}
                      </div>
                      {choice.description ? (
                        <div className="break-words text-xs font-normal text-muted-foreground">
                          {choice.description}
                        </div>
                      ) : null}
                    </div>
                  </DropdownMenuRadioItem>
                ))
              : [])
          ])}
        </DropdownMenuRadioGroup>
        {choices.length === 0 ? (
          <DropdownMenuLabel>
            {translate('agentStudio.composer.noModels', 'No matching models')}
          </DropdownMenuLabel>
        ) : null}
      </div>
    </>
  )
}
