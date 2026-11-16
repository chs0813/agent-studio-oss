import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CommentMarkdownAsync } from '@/components/sidebar/comment-markdown-lazy'
import { translate } from '@/i18n/i18n'
import { decisionMemoProse } from '../../../../shared/studio-decision-memo'
import type { RoomDecisionMemoView } from '../../../../shared/room-decision-memos'
import { errorMessage } from './use-room-mutation'

/** Department names already in the organization, so the memo can mark the ones still to set up. */
function useDepartmentNames(): [ReadonlySet<string> | null, () => void] {
  const [names, setNames] = useState<ReadonlySet<string> | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    const read = window.api.managedAgents?.getDirectory
    void read?.().then(
      (directory) => {
        if (active) {
          setNames(
            new Set(
              (directory.organizationUnits ?? [])
                .filter((unit) => unit.kind !== 'group')
                .map((unit) => unit.name)
            )
          )
        }
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [version])
  return [names, () => setVersion((value) => value + 1)]
}

/**
 * A moderator's decision memo: the reasoning as written, then the conclusion, the disputes and
 * the work items by department. Nothing is handed on until the operator approves it; to change
 * it, the operator replies in the Room like any other message.
 */
export function RoomDecisionMemoCard({
  roomId,
  eventId,
  body,
  view
}: {
  roomId: string
  eventId: string
  body: string
  view: RoomDecisionMemoView
}): React.JSX.Element {
  const [departments, reloadDepartments] = useDepartmentNames()
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState(false)
  const { memo, approved } = view
  const approve = async () => {
    setBusy(true)
    try {
      await window.api.roomV2.approveDecisionMemo(roomId, eventId)
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  const prose = decisionMemoProse(body)
  const purposes = new Map(memo.departments.map((entry) => [entry.name, entry.purpose]))
  const missing = departments
    ? [
        ...new Set([
          ...memo.departments.map((entry) => entry.name),
          ...memo.items.map((item) => item.department)
        ])
      ].filter((name) => !departments.has(name))
    : []
  const createDepartment = async (name: string) => {
    setBusy(true)
    try {
      await window.api.roomV2.createDepartment({ name, purpose: purposes.get(name) ?? '' })
      setCreated(true)
      reloadDepartments()
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-3" data-room-decision-memo={eventId}>
      {prose ? (
        <CommentMarkdownAsync content={prose} fallbackClassName="whitespace-pre-wrap" />
      ) : null}
      <section className="grid gap-2 rounded-md border border-primary/40 bg-background p-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">
            {translate('agentStudio.roomV2.memoTitle', '决策纪要')}
          </h4>
          <Badge variant={approved ? 'secondary' : 'outline'}>
            {view.superseded
              ? translate('agentStudio.roomV2.memoSuperseded', '讨论已继续，等待新的最终纪要')
              : !approved
                ? translate('agentStudio.roomV2.memoPending', '等你批准')
                : view.approvedBy === 'superior'
                  ? translate('agentStudio.roomV2.memoSuperiorApproved', '上一级已批准')
                  : view.approvedBy === 'think_tank'
                    ? translate('agentStudio.roomV2.memoApprovedByThinkTank', '智囊团已批准')
                    : translate('agentStudio.roomV2.memoApproved', '已批准')}
          </Badge>
        </div>
        <p className="text-sm">{memo.conclusion}</p>
        <p className="text-xs text-muted-foreground" data-room-memo-approval>
          {memo.approval.needsOperator
            ? translate('agentStudio.roomV2.memoNeedsOperator', '需要你批准：{{reason}}', {
                reason: memo.approval.reason
              })
            : translate('agentStudio.roomV2.memoThinkTankDecides', '智囊团自行决定：{{reason}}', {
                reason: memo.approval.reason
              })}
        </p>
        {memo.disagreements.length ? (
          <div className="grid gap-1 text-xs text-muted-foreground">
            <span className="font-medium">
              {translate('agentStudio.roomV2.memoDisagreements', '分歧')}
            </span>
            <ul className="list-disc pl-4">
              {memo.disagreements.map((entry) => (
                <li key={entry}>{entry}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {memo.items.length ? (
          <ol className="grid gap-1.5 text-xs" data-room-memo-items>
            {memo.items.map((item) => (
              <li key={`${item.department}:${item.title}`} className="grid gap-0.5">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{item.title}</span>
                  <span className="text-muted-foreground">→ {item.department}</span>
                  {departments && !departments.has(item.department) ? (
                    <Badge variant="outline" className="text-[10px]" data-room-memo-missing>
                      {translate('agentStudio.roomV2.memoDepartmentMissing', '待建')}
                    </Badge>
                  ) : null}
                </span>
                <span className="text-muted-foreground">{item.goal}</span>
                <span className="text-muted-foreground">
                  {translate('agentStudio.roomV2.memoAcceptance', '验收：{{value}}', {
                    value: item.acceptance
                  })}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
        {missing.length ? (
          <div className="grid gap-1.5 text-xs" data-room-memo-departments>
            <span className="font-medium">
              {translate('agentStudio.roomV2.memoNewDepartments', '需要新建的部门')}
            </span>
            {missing.map((name) => (
              <span key={name} className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  {purposes.get(name)
                    ? translate('agentStudio.roomV2.memoDepartmentLine', '{{name}}：{{purpose}}', {
                        name,
                        purpose: purposes.get(name) ?? ''
                      })
                    : name}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  data-room-memo-create-department={name}
                  onClick={() => void createDepartment(name)}
                >
                  {translate('agentStudio.roomV2.memoCreateDepartment', '建立')}
                </Button>
              </span>
            ))}
          </div>
        ) : null}
        {created ? (
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.roomV2.memoDepartmentCreated',
              '已在组织架构中建立。给岗位安排智能体并创建部门群聊后，等待中的工单会自动派过去。'
            )}
          </p>
        ) : null}
        {approved || view.superseded ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy} onClick={() => void approve()} data-room-memo-approve>
              {translate('agentStudio.roomV2.memoApprove', '批准')}
            </Button>
            <span className="text-xs text-muted-foreground">
              {translate('agentStudio.roomV2.memoReviseHint', '要修改，直接在下面回复意见')}
            </span>
          </div>
        )}
      </section>
    </div>
  )
}
