import { useEffect, useState } from 'react'
import type { StudioPendingAction } from '../../../../shared/studio-pending-actions'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { StudioPendingActionRow } from './StudioPendingActionRow'
import { useStudioPendingActions } from './use-studio-pending-actions'

const SHOWN = 3

/**
 * The pending notice itself carries each item's decision controls, so an approval, a
 * recovery or a resend is handled where it pops up instead of only from the cockpit list.
 */
export function StudioPendingActionToast({
  ids,
  onOpen,
  onOpenList,
  onClose
}: {
  ids: readonly string[]
  onOpen: (item: StudioPendingAction) => Promise<void>
  onOpenList: () => void
  onClose: () => void
}): React.JSX.Element {
  const snapshot = useStudioPendingActions()
  const [now] = useState(Date.now)
  const items = snapshot.items.filter((item) => ids.includes(item.id))
  const handled = items.length === 0
  useEffect(() => {
    if (handled) {
      onClose()
    }
  }, [handled, onClose])
  return (
    <div className="grid w-[380px] max-w-[calc(100vw-2rem)] rounded-md border border-border bg-popover text-popover-foreground shadow-lg">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <p className="text-sm font-medium">
          {translate('agentStudio.pendingActions.notification', '有 {{count}} 项待处理', {
            count: items.length
          })}
        </p>
        <Button size="xs" variant="ghost" onClick={onClose}>
          {translate('agentStudio.pendingActions.later', '稍后')}
        </Button>
      </div>
      <ul className="scrollbar-sleek max-h-[60vh] overflow-y-auto">
        {items.slice(0, SHOWN).map((item) => (
          <StudioPendingActionRow
            key={item.id}
            item={item}
            now={now}
            overdueMs={Number.POSITIVE_INFINITY}
            onOpen={onOpen}
          />
        ))}
      </ul>
      {items.length > SHOWN ? (
        <Button size="sm" variant="link" onClick={onOpenList}>
          {translate('agentStudio.pendingActions.openAll', '查看全部 {{count}} 项', {
            count: items.length
          })}
        </Button>
      ) : null}
    </div>
  )
}
