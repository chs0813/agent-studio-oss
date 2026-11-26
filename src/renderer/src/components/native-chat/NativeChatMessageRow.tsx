import { memo, useCallback, useRef } from 'react'
import { NativeChatDeliveryStatus } from './NativeChatDeliveryStatus'
import { NativeDirectMessageLabel } from './NativeDirectMessageLabel'
import { studioDirectMessageVisibleText } from '../../../../shared/studio-direct-message'
import type {
  NativeChatDeliveryAction,
  NativeChatMessageDelivery
} from './native-chat-message-delivery'
import CommentMarkdown, {
  type CommentMarkdownLinkClickHandler
} from '@/components/sidebar/CommentMarkdown'
import { cn } from '@/lib/utils'
import type {
  NativeChatMessage,
  NativeChatToolCallBlock
} from '../../../../shared/native-chat-types'
import { deriveNativeChatRowContent } from './native-chat-row-content'
import { NativeChatToolRun } from './NativeChatToolRun'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'
import { NativeChatMessageTimestamp } from './NativeChatMessageTimestamp'
import {
  NativeChatAgentControls,
  NativeChatImageAttachments,
  ProviderFrameRow
} from './NativeChatTranscriptChrome'
import type { NativeChatDiffReveal } from './native-chat-turn-diffs'
import { stripStudioPromptDecorations } from '../../../../shared/studio-prompt-decorations'
import type { RuntimeFileOperationArgs } from '@/runtime/runtime-file-client'

/** One message: its prose first, then a collapsible run folding all of the
 *  turn's tool activity. Monochrome per STYLEGUIDE: user prompts read as a
 *  lifted card, assistant prose as body copy, reasoning de-emphasized.
 *  Memoized: a stream frame republishes the whole transcript, but settled rows
 *  keep their block identity, so only the changed row re-renders. */
export const MessageRow = memo(function MessageRow({
  message,
  previousTodoWrite,
  previousUpdatePlan,
  revealedDiff,
  expandSignal,
  activeTurnIsWorking,
  onScrollMessageToTop,
  onLinkClick,
  allowFileUriLinks = false,
  delivery,
  onDeliveryAction,
  activityExpandOverride,
  structuredActivityUi = true,
  runtimeContext
}: {
  message: NativeChatMessage
  previousTodoWrite?: NativeChatToolCallBlock
  previousUpdatePlan?: NativeChatToolCallBlock
  revealedDiff?: NativeChatDiffReveal
  expandSignal: boolean
  activeTurnIsWorking?: boolean
  /** Align this message's top to the top of the scroll viewport. */
  onScrollMessageToTop: (el: HTMLElement) => void
  onLinkClick?: CommentMarkdownLinkClickHandler
  allowFileUriLinks?: boolean
  /** Where this message the person sent stands, shown as one line under the bubble. */
  delivery?: NativeChatMessageDelivery
  onDeliveryAction?: (action: NativeChatDeliveryAction) => Promise<void>
  activityExpandOverride?: boolean
  structuredActivityUi?: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
}): React.JSX.Element | null {
  const rowRef = useRef<HTMLDivElement | null>(null)
  // One pass per block set, shared with the list that decides whether this row
  // occupies a slot — so "draws nothing" means the same thing to both.
  const content = deriveNativeChatRowContent(message.blocks)
  const { hasImages, prose, subagentGroups, tools } = content
  const isUser = message.role === 'user'
  // Every system's user rows show the person's words, not what Studio added for the Agent.
  const markdown = isUser
    ? studioDirectMessageVisibleText(
        stripStudioPromptDecorations(content.markdown),
        delivery?.origin
      )
    : content.markdown
  const isReasoning = message.role === 'reasoning'
  const isSystem = message.role === 'system'
  const providerFrame = message.blocks.find((block) => block.type === 'text' && block.providerFrame)

  const scrollToTop = useCallback(() => {
    if (rowRef.current) {
      onScrollMessageToTop(rowRef.current)
    }
  }, [onScrollMessageToTop])

  // Skip rows with nothing renderable so the transcript shows no empty/ghost
  // bubble.
  // After all hooks, so hook order stays unconditional.
  if (markdown.length === 0 && !hasImages && tools.length === 0 && subagentGroups.length === 0) {
    return null
  }

  const notice = isSystem
    ? message.blocks.find(
        (block) =>
          block.type === 'text' && (block.presentation !== undefined || block.tone !== undefined)
      )
    : undefined
  if (notice?.type === 'text') {
    return (
      <div ref={rowRef}>
        <NativeChatNoticeRow
          block={notice}
          onLinkClick={onLinkClick}
          allowFileUriLinks={allowFileUriLinks}
        />
      </div>
    )
  }

  if (providerFrame) {
    return (
      <div ref={rowRef}>
        <ProviderFrameRow block={providerFrame} />
      </div>
    )
  }

  if (isUser) {
    return (
      <div
        ref={rowRef}
        className={cn(
          'group relative flex flex-col gap-0.5',
          delivery?.origin ? 'items-start' : 'items-end'
        )}
      >
        {delivery?.origin ? <NativeDirectMessageLabel origin={delivery.origin} /> : null}
        {/* User turns get a distinct muted fill (not the card/canvas color) so
            the prompt reads apart from the assistant's body copy. */}
        <div
          className={cn(
            'max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed text-foreground shadow-xs',
            delivery?.origin
              ? 'rounded-tl-sm border bg-background'
              : 'rounded-br-sm border border-border/40 bg-muted/80'
          )}
        >
          {markdown ? (
            <>
              <NativeChatImageAttachments
                blocks={prose}
                runtimeContext={runtimeContext}
                enablePreview={runtimeContext !== undefined}
              />
              {/* Shown as typed: a prompt is not Markdown, so `i*i` must not turn italic. */}
              <p data-native-chat-user-text className="whitespace-pre-wrap break-words">
                {markdown}
              </p>
            </>
          ) : (
            <NativeChatImageAttachments
              blocks={prose}
              runtimeContext={runtimeContext}
              enablePreview={runtimeContext !== undefined}
            />
          )}
        </div>
        <NativeChatMessageTimestamp
          timestamp={message.timestamp}
          focusable
          className="select-none transition-opacity can-hover:pointer-events-none can-hover:opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100"
        />
        {delivery ? (
          <NativeChatDeliveryStatus delivery={delivery} onAction={onDeliveryAction} />
        ) : null}
      </div>
    )
  }

  // Plain assistant prose is the copyable unit; reasoning/system asides stay
  // chrome-free. Controls reveal on hover/keyboard focus and stay visible on touch.
  const showControls = !isReasoning && !isSystem && markdown.length > 0

  return (
    <div
      ref={rowRef}
      className={cn(
        'group relative max-w-full select-text text-sm leading-relaxed text-foreground',
        // Reasoning is the agent thinking aloud — quieter, italic, like an aside.
        isReasoning && 'border-l-2 border-border/60 pl-3 italic text-muted-foreground',
        isSystem && 'text-xs text-muted-foreground'
      )}
    >
      {delivery?.origin && delivery.directReply && !isReasoning && !isSystem ? (
        <NativeDirectMessageLabel origin={delivery.origin} outgoingReply={delivery.directReply} />
      ) : null}
      <NativeChatImageAttachments
        blocks={prose}
        runtimeContext={runtimeContext}
        enablePreview={runtimeContext !== undefined}
      />
      {markdown ? (
        <CommentMarkdown
          content={markdown}
          variant="document"
          className="text-sm"
          onLinkClick={onLinkClick}
          allowFileUriLinks={allowFileUriLinks}
          linkifyFilePaths={onLinkClick !== undefined}
        />
      ) : null}
      {tools.length > 0 || subagentGroups.length > 0 ? (
        <NativeChatToolRun
          blocks={tools}
          previousTodoWrite={previousTodoWrite}
          previousUpdatePlan={previousUpdatePlan}
          revealedDiff={revealedDiff}
          onRevealDiff={onScrollMessageToTop}
          onLinkClick={onLinkClick}
          subagentGroups={subagentGroups}
          expandSignal={expandSignal}
          expandOverride={activityExpandOverride}
          activeTurnIsWorking={activeTurnIsWorking}
          structuredActivityUi={structuredActivityUi}
          disclosureId={message.id}
        />
      ) : null}
      {showControls ? (
        <NativeChatAgentControls
          markdown={markdown}
          timestamp={message.timestamp}
          onScrollToTop={scrollToTop}
          className="mt-1 -mb-5 w-fit select-none transition-opacity can-hover:pointer-events-none can-hover:opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100"
        />
      ) : null}
    </div>
  )
})
