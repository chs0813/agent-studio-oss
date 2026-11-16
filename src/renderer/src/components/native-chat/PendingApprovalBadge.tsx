import { ShieldQuestion } from 'lucide-react'
import { translate } from '@/i18n/i18n'

/** A list row's "waiting for your approval" marker, shown where the conversation lives. */
export function PendingApprovalBadge(): React.JSX.Element {
  return (
    <span
      data-pending-approval-badge
      className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/15 px-1.5 py-px text-[10px] font-medium text-amber-700 dark:text-amber-400"
    >
      <ShieldQuestion className="size-2.5" aria-hidden />
      {translate('nativeApprovals.awaiting', 'Awaiting approval')}
    </span>
  )
}
