import { Button } from '../ui/button'
import { translate } from '@/i18n/i18n'
import type { StudioExternalWritebackAttempt } from '../../../../shared/studio-external-task-writeback'
import { Badge } from '../ui/badge'
export function ExternalTaskWritebackAttemptView({
  attempt,
  onOpenApproval
}: {
  onOpenApproval?: () => void
  attempt: StudioExternalWritebackAttempt
}): React.JSX.Element {
  const published = attempt.status === 'confirmed' && Boolean(attempt.receipt)
  const label = published
    ? translate('agentStudio.externalTasks.published', 'Published with provider receipt')
    : attempt.status === 'pending'
      ? translate('agentStudio.externalTasks.pending', 'Awaiting original approval')
      : attempt.status === 'declined'
        ? translate('agentStudio.externalTasks.declined', 'Original approval declined')
        : attempt.status === 'sending'
          ? translate('agentStudio.externalTasks.sending', 'Approved; publication is not confirmed')
          : attempt.status === 'blocked'
            ? translate(
                'agentStudio.externalTasks.blocked',
                'Approved; source or execution conditions need verification before sending.'
              )
            : translate(
                'agentStudio.externalTasks.unknown',
                'Publication result is unverified. Read original evidence; do not resend.'
              )
  return (
    <article className="space-y-2 rounded border p-3">
      <Badge variant="outline">{label}</Badge>
      {onOpenApproval ? (
        <Button size="sm" variant="outline" onClick={onOpenApproval}>
          {translate('agentStudio.externalTasks.queue', 'Open original approval queue')}
        </Button>
      ) : null}
      <p className="break-all font-mono text-xs">{attempt.action.attemptId}</p>
      <pre className="scrollbar-sleek max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs">
        {attempt.body}
      </pre>
      {published && attempt.receipt ? (
        <p className="break-all text-xs">
          {attempt.receipt.id}
          {attempt.receipt.state ? ` · ${attempt.receipt.state}` : ''}
          {attempt.receipt.url ? ` · ${attempt.receipt.url}` : ''}
        </p>
      ) : null}
    </article>
  )
}
