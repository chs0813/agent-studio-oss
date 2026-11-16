import { createContext, useContext, useState, type ReactNode } from 'react'
import type { TaskSourceContext } from '../../../../shared/task-source-context'
import type { StudioExternalTaskItem } from '../../../../shared/studio-external-task-ticket'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { ExternalTaskTicketDialog } from './ExternalTaskTicketDialog'
import { externalTaskSourceBlocker, externalTaskTicketKey } from './external-task-ticket-context'
import type { ExternalTaskSelection } from './use-external-task-ticket-import'
const Conversion = createContext<((selection: ExternalTaskSelection) => void) | null>(null)
export function TaskTicketConversionProvider({
  children
}: {
  children: ReactNode
}): React.JSX.Element {
  const [selection, setSelection] = useState<ExternalTaskSelection | null>(null)
  return (
    <Conversion.Provider value={setSelection}>
      {children}
      {selection ? (
        <ExternalTaskTicketDialog
          key={externalTaskTicketKey(selection)}
          selection={selection}
          onClose={() => setSelection(null)}
        />
      ) : null}
    </Conversion.Provider>
  )
}
export function ExternalTaskTicketAction({
  sourceContext,
  item
}: {
  sourceContext?: TaskSourceContext | null
  item: StudioExternalTaskItem
}): React.JSX.Element {
  const open = useContext(Conversion)
  const blocker = externalTaskSourceBlocker(sourceContext)
  let reason: string | null = null
  if (!open) {
    reason = translate(
      'agentStudio.externalTasks.originalView',
      'Open the original Tasks view to convert this item.'
    )
  } else if (blocker) {
    reason = `${translate('agentStudio.externalTasks.incomplete', 'The original task source is incomplete or unavailable.')} (${blocker})`
  } else if (!window.api?.roomV2?.importExternalTaskTicket) {
    reason = translate(
      'agentStudio.externalTasks.unavailable',
      'The original ticket import owner is unavailable.'
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex" tabIndex={reason ? 0 : undefined}>
          <Button
            variant="outline"
            size="sm"
            disabled={Boolean(reason)}
            onClick={() => {
              if (open && sourceContext && !reason) {
                open({ sourceContext, item })
              }
            }}
          >
            {translate('agentStudio.externalTasks.convert', 'Convert to work order')}
          </Button>
        </span>
      </TooltipTrigger>
      {reason ? <TooltipContent>{reason}</TooltipContent> : null}
    </Tooltip>
  )
}
