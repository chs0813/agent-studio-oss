import { useRef, useState, type KeyboardEvent } from 'react'
import { Loader2, Plus, Send, Square } from 'lucide-react'

import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2Member } from '../../../../shared/room-v2-types'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { RoomMentionPicker, type RoomMentionAccessibility } from './RoomMentionPicker'
import {
  filterRoomMentionOptions,
  roomMentionOptions,
  roomMentionPresent,
  roomMentionQuery,
  updateRoomMention,
  type RoomMentionOption,
  type RoomSelectedMention
} from './room-mention-input'
import { translate } from '@/i18n/i18n'

type Props = Readonly<{
  archived: boolean
  activeMembers: readonly RoomV2Member[]
  agentById: ReadonlyMap<string, ManagedAgentInstance>
  composer: string
  mutating: boolean
  onComposerChange: (value: string) => void
  onSend: (targetAgentIds: string[]) => void
  /** True while a member is working on a Room message; Stop is enabled only then. */
  running?: boolean
  /** Discussion mode: every message goes to every member, so there is no @ to explain. */
  discussion?: boolean
  onStop?: () => void
}>

export function RoomMessageComposer({
  archived,
  activeMembers,
  agentById,
  composer,
  mutating,
  onComposerChange,
  onSend,
  running = false,
  discussion = false,
  onStop
}: Props): React.JSX.Element {
  const textarea = useRef<HTMLTextAreaElement>(null)
  const pasted = useRef(false)
  const suppressQuery = useRef(false)
  const [ariaIds, setAriaIds] = useState<RoomMentionAccessibility | null>(null)
  const [mentions, setMentions] = useState<RoomSelectedMention[]>([])
  const [query, setQuery] = useState<ReturnType<typeof roomMentionQuery>>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const selectedMentions = mentions.filter((mention) => roomMentionPresent(composer, mention))
  const options = roomMentionOptions(activeMembers, agentById)
  if (activeMembers.length) {
    options.push({
      agentId: 'room:mention-all',
      name: translate('agentStudio.roomV2.mentionAll', '所有人'),
      system: ''
    })
  }
  const suggestions = query ? filterRoomMentionOptions(options, query.query) : []
  const showSuggestions = query !== null && !archived
  const effectiveTargets = [
    ...new Set(selectedMentions.flatMap((mention) => mention.agentIds ?? [mention.agentId]))
  ].sort()
  const invalidMention = effectiveTargets.some(
    (id) =>
      !agentById.has(id) ||
      !activeMembers.some((member) => member.status === 'active' && member.agentId === id)
  )

  const chooseMention = (option: RoomMentionOption): void => {
    const caret = textarea.current?.selectionStart ?? composer.length
    const currentQuery = roomMentionQuery(composer, caret)
    if (!currentQuery || archived || mutating) {
      return
    }
    const text = `@${option.name}`
    const next = `${composer.slice(0, currentQuery.atIndex)}${text} ${composer.slice(caret)}`
    if (next.length > 12_000) {
      return
    }
    setMentions((current) => [
      ...current.flatMap((mention) => {
        const updated = updateRoomMention(composer, next, mention)
        return updated ? [updated] : []
      }),
      {
        agentId: option.agentId,
        start: currentQuery.atIndex,
        text,
        ...(option.agentId === 'room:mention-all'
          ? { agentIds: activeMembers.map((member) => member.agentId) }
          : {})
      }
    ])
    onComposerChange(next)
    setQuery(null)
    requestAnimationFrame(() => {
      textarea.current?.focus()
      textarea.current?.setSelectionRange(
        currentQuery.atIndex + text.length + 1,
        currentQuery.atIndex + text.length + 1
      )
    })
  }

  const syncQuery = (input: HTMLTextAreaElement): void => {
    setQuery(roomMentionQuery(input.value, input.selectionStart))
    setActiveIndex(0)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Why composition is checked first: confirming a Chinese, Japanese or Korean candidate with
    // Enter must never send. `isComposing` is true for that keystroke, so it is swallowed before
    // any binding is considered.
    if (event.nativeEvent.isComposing) {
      return
    }
    if (showSuggestions) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setQuery(null)
        return
      }
      if (suggestions.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key)) {
        event.preventDefault()
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          setActiveIndex(
            (current) =>
              (current + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) %
              suggestions.length
          )
        } else {
          const option = suggestions[activeIndex] ?? suggestions[0]
          if (option) {
            chooseMention(option)
          }
        }
        return
      }
      // Why Enter dismisses an empty picker instead of sending: the reader is mid-mention, so a
      // half-typed `@zz` is not a finished address. Enter resolves the picker first and sends on
      // the next press, which keeps one keystroke from waking an Agent nobody meant to name.
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        setQuery(null)
        return
      }
    }
    // Enter sends, Shift+Enter starts a new line. Why the modifier binding was dropped rather
    // than kept alongside: two send gestures for one action is the kind of duplicated affordance
    // this shell avoids elsewhere, and the reader who wants a newline has a dedicated key.
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      if (!mutating && !archived && !invalidMention && composer.trim()) {
        onSend(effectiveTargets)
      }
    }
  }

  return (
    <div className="shrink-0 border-t px-3 pt-3 pb-2">
      <div className="relative flex items-end gap-2 rounded-lg border bg-input/20 p-2 shadow-xs focus-within:ring-2 focus-within:ring-ring/50">
        {/* Why the attachment entry is placed and marked unavailable rather than left out
            or made to open an empty panel: this is where a reader reaches for "more than
            text", and a control that opens nothing teaches them to distrust the ones
            beside it. The state is `aria-disabled` and not `disabled` because `disabled`
            adds `pointer-events-none`, which would put the explanation out of reach for
            the pointer and the tab order both. Nothing is behind it yet — `RoomV2Event`
            carries plain text and there is no upload path — so it holds no handler at
            all, and connecting it later is removing this guard rather than moving the
            control. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-disabled
              aria-label={translate('agentStudio.roomV2.attachUnavailable', '附件 · 尚未接入')}
              // Why the hover treatment is cancelled by hand: the control is unavailable
              // in every state, so the accent wash a ghost button lights up with on hover
              // would be the one thing on screen claiming it can be pressed.
              className="cursor-not-allowed opacity-50 hover:bg-transparent hover:text-current"
              data-room-attach
            >
              <Plus />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {translate('agentStudio.roomV2.attachUnavailable', '附件 · 尚未接入')}
          </TooltipContent>
        </Tooltip>
        {showSuggestions ? (
          <RoomMentionPicker
            options={suggestions}
            activeIndex={activeIndex}
            onSelect={chooseMention}
            onAccessibilityChange={setAriaIds}
          />
        ) : null}
        <textarea
          ref={textarea}
          value={composer}
          onChange={(event) => {
            const next = event.currentTarget.value
            suppressQuery.current = pasted.current
            setMentions((current) =>
              pasted.current
                ? []
                : current.flatMap((mention) => {
                    const updated = updateRoomMention(composer, next, mention)
                    return updated ? [updated] : []
                  })
            )
            if (pasted.current) {
              setQuery(null)
            } else {
              syncQuery(event.currentTarget)
            }
            pasted.current = false
            onComposerChange(next)
          }}
          onPaste={() => {
            pasted.current = true
            suppressQuery.current = true
            setMentions([])
            setQuery(null)
          }}
          onClick={(event) => {
            if (query && !suppressQuery.current) {
              syncQuery(event.currentTarget)
            }
          }}
          onBlur={() => setQuery(null)}
          onKeyUp={(event) => {
            if (
              query &&
              !suppressQuery.current &&
              !['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key) &&
              !event.nativeEvent.isComposing
            ) {
              syncQuery(event.currentTarget)
            }
          }}
          aria-expanded={showSuggestions}
          aria-controls={showSuggestions ? ariaIds?.listId : undefined}
          aria-activedescendant={showSuggestions ? ariaIds?.activeId : undefined}
          aria-autocomplete="list"
          role="combobox"
          maxLength={12_000}
          onKeyDown={handleKeyDown}
          disabled={archived}
          aria-label={translate('agentStudio.roomV2.message', 'Room 消息')}
          placeholder={
            archived
              ? translate('agentStudio.roomV2.archivedComposer', '已归档 Room 不能发送消息')
              : // Why the guidance is the placeholder: it explains the empty composer and gets out
                // of the way as soon as the reader starts typing.
                discussion
                ? translate(
                    'agentStudio.roomV2.discussionComposer',
                    '讨论模式：消息会发给所有成员，大家按轮次发言；按停止可结束讨论。'
                  )
                : translate(
                    'agentStudio.roomV2.durableNotice',
                    '未 @ 的消息保存在群里；输入 @ 选择一位、多位成员或所有人来请求回复。'
                  )
          }
          className="scrollbar-sleek min-h-12 max-h-36 flex-1 resize-none bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground"
        />
        <Button
          // Why the button widens to carry the count: sending is the one action here that spends
          // something real, and with Enter bound to it the count has to be readable before the
          // key is pressed. A count only in the notice below sits outside where the reader is
          // looking while typing.
          size={effectiveTargets.length > 0 ? 'sm' : 'icon'}
          data-room-send
          onClick={() => onSend(effectiveTargets)}
          disabled={!composer.trim() || mutating || archived || invalidMention}
          aria-label={
            effectiveTargets.length > 0
              ? translate('agentStudio.roomV2.sendToMembers', '发送给 {{count}} 位成员', {
                  count: effectiveTargets.length
                })
              : translate('agentStudio.roomV2.send', '发送')
          }
        >
          {mutating ? <Loader2 className="animate-spin" /> : <Send />}
          {effectiveTargets.length > 0 ? <span>{effectiveTargets.length}</span> : null}
        </Button>
        {onStop ? (
          <Button
            size="icon"
            variant="outline"
            data-room-stop
            onClick={onStop}
            disabled={!running || archived}
            aria-label={translate('agentStudio.roomV2.stop', '停止')}
            title={translate(
              'agentStudio.roomV2.stopDescription',
              '停止：正在回复的成员会把话说完，之后不再继续讨论或互相 @，直到你发下一条消息'
            )}
          >
            <Square />
          </Button>
        ) : null}
      </div>
      {invalidMention ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {translate(
            'agentStudio.roomV2.invalidMention',
            'A mentioned member has left this Room or their identity cannot be verified. Select again; the message has not been sent.'
          )}
        </p>
      ) : null}
    </div>
  )
}
