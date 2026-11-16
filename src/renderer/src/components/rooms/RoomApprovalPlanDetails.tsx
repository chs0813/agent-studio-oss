import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { translate } from '@/i18n/i18n'

export function RoomApprovalPlanDetails({
  event
}: {
  event: Pick<RoomV2Event, 'approvalPlan' | 'approvalPlanReadback'>
}): React.JSX.Element | null {
  const content = event.approvalPlan ?? event.approvalPlanReadback
  if (!content) {
    return null
  }
  const label = event.approvalPlan
    ? translate('agentStudio.roomV2.planDetails', '批准清单（完整参数）')
    : translate('agentStudio.roomV2.planReadback', '方案执行结果与组织读回')
  return (
    <details className="mt-2">
      <summary className="cursor-pointer">{label}</summary>
      <pre
        tabIndex={0}
        aria-label={label}
        className="mt-1 max-h-96 overflow-auto scrollbar-sleek whitespace-pre-wrap break-words text-xs"
      >
        {JSON.stringify(content, null, 2)}
      </pre>
    </details>
  )
}
