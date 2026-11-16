import type { StudioDashboardWorkflow } from '../../../../shared/studio-dashboard-operations'
import { DashboardOperationTargetButton } from './DashboardOperationTargetButton'
import { DashboardTicketDetailsSheet } from './DashboardTicketDetailsSheet'
import { useState } from 'react'
import type { StudioDashboardTicket } from '../../../../shared/studio-ops-dashboard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem
} from '@/components/ui/select'
import { translate } from '@/i18n/i18n'
import { ticketCopy } from '@/i18n/studio-ticket-copy'
import { toast } from 'sonner'
import { formatRoomRecency } from '../rooms/room-relative-time'
import { openStudioActionTarget } from './open-studio-pending-action'

export function DashboardTickets({
  tickets,
  now,
  workflows
}: {
  tickets: readonly StudioDashboardTicket[]
  now: number
  workflows?: readonly StudioDashboardWorkflow[]
}): React.JSX.Element {
  const [department, setDepartment] = useState('*')
  const [closed, setClosed] = useState(false)
  const departments = [...new Set(tickets.map(({ ticket }) => ticket.department))].sort()
  const groups = new Map<
    string,
    { department: string; status: string; rows: StudioDashboardTicket[] }
  >()
  for (const row of tickets) {
    if (
      (!closed && row.ticket.status === 'accepted') ||
      (department !== '*' && row.ticket.department !== department)
    ) {
      continue
    }
    const status = row.stalled
      ? translate('agentStudio.dashboard.stalled', '停滞')
      : ticketCopy(row.ticket.status)
    const key = JSON.stringify([row.ticket.department, status])
    const group = groups.get(key) ?? { department: row.ticket.department, status, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={department} onValueChange={setDepartment}>
          <SelectTrigger
            className="w-48 max-w-full"
            aria-label={translate('agentStudio.dashboard.department', '部门')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="*">
              {translate('agentStudio.dashboard.allDepartments', '全部部门')}
            </SelectItem>
            {departments.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant={closed ? 'secondary' : 'outline'}
          aria-pressed={closed}
          onClick={() => setClosed(!closed)}
        >
          {translate('agentStudio.dashboard.showClosed', '显示已关闭')}
        </Button>
      </div>
      {!groups.size ? (
        <p className="text-sm text-muted-foreground">
          {translate('agentStudio.dashboard.noTickets', '没有符合条件的工单')}
        </p>
      ) : null}
      {[...groups].map(([key, group]) => (
        <div key={key} className="space-y-2">
          <h3 className="flex flex-wrap gap-2 text-sm font-medium">
            {group.department} · {group.status}
            <Badge variant="secondary">{group.rows.length}</Badge>
          </h3>
          <ul className="space-y-2">
            {group.rows.map(({ ticket, lastActivity, stalled, leadName }) => {
              const roomId =
                ticket.dispatch?.roomId ??
                (ticket.requester.kind === 'agent' ? ticket.requester.roomId : null)
              return (
                <li
                  key={ticket.ticketId}
                  className="min-w-0 space-y-1 rounded-md border p-3"
                  data-dashboard-ticket={ticket.ticketId}
                  data-stalled={stalled}
                >
                  <Button
                    size="sm"
                    variant="link"
                    className="h-auto max-w-full whitespace-normal px-0 text-left"
                    onClick={() =>
                      void openStudioActionTarget(
                        { kind: 'ticket', ticketId: ticket.ticketId, roomId },
                        ticket.title
                      ).catch(() =>
                        toast.error(
                          translate(
                            'agentStudio.pendingActions.targetUnavailable',
                            '原处理位置当前不可用，请稍后重试'
                          )
                        )
                      )
                    }
                  >
                    {ticket.title}
                  </Button>
                  {ticket.waitingReason ? (
                    <p className="text-xs text-muted-foreground">
                      {ticketCopy(ticket.waitingReason)}
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {lastActivity
                      ? translate('agentStudio.dashboard.lastActivity', '最后活动：{{time}}', {
                          time: formatRoomRecency(lastActivity.at, now)
                        })
                      : translate('agentStudio.dashboard.noRelatedActivity', '尚未找到关联群活动')}
                  </p>
                  {ticket.dispatch ? (
                    <p className="break-words text-xs text-muted-foreground">
                      {translate('agentStudio.dashboard.owner', '负责人：{{name}}', {
                        name:
                          leadName ??
                          translate('agentStudio.dashboard.ownerUnknown', '身份暂不可用')
                      })}
                    </p>
                  ) : null}
                  {workflows
                    ?.filter(
                      (workflow) =>
                        workflow.verification === 'bound' &&
                        workflow.ticketId === ticket.ticketId &&
                        workflow.target !== null &&
                        ticket.execution?.mode === 'workflow' &&
                        ticket.execution.workflowRunId === workflow.runId
                    )
                    .map((workflow) => (
                      <DashboardOperationTargetButton
                        key={workflow.runId}
                        target={workflow.target}
                        title={ticket.title}
                      >
                        {translate('agentStudio.cockpitOperations.openRun', 'Open original run')}
                      </DashboardOperationTargetButton>
                    ))}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      <DashboardTicketDetailsSheet />
    </div>
  )
}
