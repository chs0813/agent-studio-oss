import { ChevronRight, ListTree } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { deriveNativeChatRowContent } from './native-chat-row-content'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'

const NAMES_SHOWN = 3

/** Names of the tools a run used, first use first, each once. */
function stepToolNames(steps: readonly NativeChatTranscriptSlot[]): string[] {
  const names = new Set<string>()
  for (const step of steps) {
    for (const tool of deriveNativeChatRowContent(step.message.blocks).tools) {
      const name = tool.type === 'tool-call' ? tool.name.trim().split('\n')[0] : ''
      if (name) {
        names.add(name)
      }
    }
  }
  return [...names]
}

/** One line standing for a run of steps in the running turn; it opens them in place. */
export function NativeChatStepGroupSummary({
  group,
  onToggle
}: {
  group: NonNullable<NativeChatTranscriptSlot['stepGroup']>
  onToggle: () => void
}): React.JSX.Element {
  const names = stepToolNames(group.steps)
  const shown = names.slice(0, NAMES_SHOWN).join(' · ')
  const label =
    names.length === 0
      ? translate('components.native-chat.steps.thought', 'Thought')
      : names.length > NAMES_SHOWN
        ? translate('components.native-chat.steps.usedMore', 'Used {{names}} and {{count}} more', {
            names: shown,
            count: names.length - NAMES_SHOWN
          })
        : translate('components.native-chat.steps.used', 'Used {{names}}', { names: shown })
  return (
    <button
      type="button"
      data-native-chat-step-group-toggle
      aria-expanded={group.expanded}
      className="flex min-h-7 w-full min-w-0 items-center gap-1.5 text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={onToggle}
    >
      <ListTree aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
      <ChevronRight
        aria-hidden
        className={`size-3.5 shrink-0 transition-transform${group.expanded ? ' rotate-90' : ''}`}
      />
    </button>
  )
}
