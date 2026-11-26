import { ChevronRight, ShieldQuestion } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type { ChatApproval } from './native-chat-interactive-prompt'

export type NativeChatApprovalCardProps = {
  approval: ChatApproval
  /** Send the chosen option's literal string to the agent's PTY. */
  onChoose: (send: string) => void
  /** `embedded` sits inside another surface (the pending-action notice): no outer frame. */
  variant?: 'inline' | 'embedded'
}

/**
 * Native renderer for an agent tool-approval (PermissionRequest). The request reads as one
 * clamped line block; the raw tool input stays folded until asked for. The first option is
 * the affirmative action and gets the primary styling; every label wraps instead of
 * overflowing, so long provider labels never push buttons out of the card.
 */
export function NativeChatApprovalCard({
  approval,
  onChoose,
  variant = 'inline'
}: NativeChatApprovalCardProps): React.JSX.Element {
  const embedded = variant === 'embedded'
  const body = (
    <div
      className={cn(
        'flex w-full min-w-0 flex-col gap-2.5',
        !embedded && 'rounded-lg border border-border bg-card px-3.5 py-3 shadow-xs'
      )}
      data-approval-card={variant}
    >
      <div className="flex min-w-0 items-start gap-2">
        <ShieldQuestion className="mt-0.5 size-4 shrink-0 text-agent-question-text" />
        <p
          className="line-clamp-3 min-w-0 break-all text-sm font-medium text-foreground"
          title={approval.title}
        >
          {approval.title}
        </p>
      </div>
      {approval.detail ? (
        <details className="group min-w-0 pl-6">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
            {translate('agentStudio.nativeChat.approvalDetail', '查看完整请求')}
          </summary>
          <pre className="scrollbar-sleek mt-1.5 max-h-40 overflow-auto rounded-md bg-muted px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-muted-foreground">
            {approval.detail}
          </pre>
        </details>
      ) : null}
      <div className={cn('flex min-w-0 flex-wrap gap-1.5', embedded ? 'pl-0' : 'pl-6')}>
        {approval.options.map((opt, i) => (
          <Button
            key={`${opt.label}-${i}`}
            type="button"
            size="sm"
            variant={i === 0 ? 'default' : 'outline'}
            className={cn(
              'h-auto min-h-8 max-w-full py-1.5 text-left leading-snug whitespace-normal',
              embedded && 'w-full justify-start'
            )}
            onClick={() => onChoose(opt.send)}
          >
            {opt.label}
          </Button>
        ))}
      </div>
    </div>
  )
  return embedded ? (
    body
  ) : (
    <div className="shrink-0 bg-background">
      <div className="mx-auto w-full max-w-4xl px-3 pt-2 pb-1 sm:px-4">{body}</div>
    </div>
  )
}
