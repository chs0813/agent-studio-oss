import { useEffect, useState } from 'react'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import { i18n } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { useSessionArtifacts } from '../right-sidebar/use-session-artifacts'

const COPY = {
  zh: {
    name: '作品名',
    version: '版本',
    ticket: '工单',
    status: '状态',
    select: '选择岗位会话查看作品。',
    empty: '当前会话暂无已登记作品。',
    unavailable: '作品来源暂不可读取，请刷新重试。',
    loading: '正在读取作品…',
    refresh: '刷新',
    unknown: '未登记',
    unlinked: '未关联工单',
    ticketError: '工单关联读取失败',
    queued: '排队中',
    leased: '已分配',
    running: '执行中',
    blocked: '待处理',
    completed: '已完成',
    failed: '失败',
    cancelled: '已取消'
  },
  en: {
    name: 'Work',
    version: 'Version',
    ticket: 'Ticket',
    status: 'Status',
    select: 'Select a role conversation to view its works.',
    empty: 'No recorded works in this conversation.',
    unavailable: 'The work source is unavailable. Refresh to retry.',
    loading: 'Loading works…',
    refresh: 'Refresh',
    unknown: 'Unrecorded',
    unlinked: 'No linked ticket',
    ticketError: 'Ticket links unavailable',
    queued: 'Queued',
    leased: 'Assigned',
    running: 'Running',
    blocked: 'Blocked',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled'
  }
} as const

export function EaselWorksList({ tab }: { tab?: TerminalTab }): React.JSX.Element {
  const copy = COPY[i18n.language === 'zh' ? 'zh' : 'en']
  return tab ? (
    <SessionWorks key={tab.id} tab={tab} />
  ) : (
    <div className="p-3 text-sm">
      <table className="w-full table-fixed text-left">
        <thead>
          <tr>
            {[copy.name, copy.version, copy.ticket, copy.status].map((label) => (
              <th key={label} className="p-2 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
      </table>
      <p className="py-4 text-muted-foreground">{copy.select}</p>
    </div>
  )
}

function SessionWorks({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const copy = COPY[i18n.language === 'zh' ? 'zh' : 'en']
  const { request, state, refresh } = useSessionArtifacts(tab)
  const result = state.phase === 'resolved' ? state.result : null
  const tasks = result?.status === 'ready' ? result.tasks : []
  const [tickets, setTickets] = useState<StudioTicket[] | null>(null)
  const [ticketError, setTicketError] = useState(false)
  useEffect(() => {
    let cancelled = false
    setTickets(null)
    setTicketError(false)
    if (result?.status !== 'ready') {
      return
    }
    void window.api.roomV2.listTickets().then(
      (items) => {
        if (!cancelled) {
          setTickets(items)
        }
      },
      () => {
        if (!cancelled) {
          setTicketError(true)
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [result])

  const message = !request
    ? copy.select
    : state.phase === 'loading'
      ? copy.loading
      : result?.status === 'empty'
        ? copy.empty
        : result?.status !== 'ready'
          ? copy.unavailable
          : null
  return (
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto p-3 text-sm">
      <Button variant="ghost" size="sm" onClick={refresh}>
        {copy.refresh}
      </Button>
      {message ? (
        <p role="status" className="py-4 text-muted-foreground">
          {message}
        </p>
      ) : null}
      {ticketError ? <p role="alert">{copy.ticketError}</p> : null}
      <table className="w-full table-fixed text-left">
        <thead>
          <tr>
            {[copy.name, copy.version, copy.ticket, copy.status].map((label) => (
              <th key={label} className="p-2 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tasks.flatMap((task) =>
            task.artifactRefs.map((ref) => {
              const linked = tickets?.filter((ticket) =>
                ticket.taskContractIds.includes(task.taskId)
              )
              return (
                <tr key={`${task.taskKey}:${ref.refId}`} className="border-t">
                  <td className="break-words p-2" title={ref.uri}>
                    {ref.uri.split(/[\\/]/).at(-1) || ref.refId}
                  </td>
                  <td className="break-words p-2" title={ref.sha256}>
                    {ref.sha256 ? ref.sha256.slice(7, 19) : copy.unknown}
                  </td>
                  <td className="break-words p-2">
                    {ticketError
                      ? copy.ticketError
                      : linked
                        ? linked
                            .map((ticket) => `${ticket.title} (${ticket.ticketId})`)
                            .join('、') || copy.unlinked
                        : copy.loading}
                  </td>
                  <td className="p-2">{copy[task.status]}</td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </div>
  )
}
