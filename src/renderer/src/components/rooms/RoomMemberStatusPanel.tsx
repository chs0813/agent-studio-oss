import { ReportedModelLabel } from '../studio-ops/ReportedModelLabel'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { useEffect, useState } from 'react'
import type { RoomV2MemberActivity, RoomV2Snapshot } from '../../../../shared/room-v2-api-types'
import { AgentStateDot } from '@/components/AgentStateDot'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type { AgentStateVisualStatus } from '@/lib/agent-status'
import { summarizeRoomMembers } from './room-member-summary'
import { RoomMemberRenewButton } from './RoomMemberRenewButton'
import { roomAgentName } from './room-agent-name'
import { RoomMemberSessionControls } from './RoomMemberSessionControls'
import { RoomMemberAttention } from './RoomMemberAttention'
import { AgentGlobalActivity } from '../studio-ops/AgentGlobalActivity'

/**
 * How each state a member can be in reads in words, and the weight it carries.
 *
 * Why the copy is a table rather than three call sites: the panel and its summary must say the same
 * thing about the same state, and a `Record` over the visual vocabulary means adding a state without
 * deciding how it reads is a build error rather than a row that quietly renders nothing.
 *
 * Why `working` is the one state at full foreground weight: it is the only one that says something
 * is happening. `permission` is the one the reader has to act on, so it borrows the attention
 * colour the question glyph already uses, and `done` is history and stays muted.
 */
const STATUS_COPY: Record<AgentStateVisualStatus, { key: string; fallback: string; tone: string }> =
  {
    working: {
      key: 'agentStudio.roomV2.memberWorking',
      fallback: '正在工作',
      tone: 'text-foreground'
    },
    permission: {
      key: 'agentStudio.roomV2.memberAttention',
      fallback: '需要处理',
      tone: 'text-agent-question-text'
    },
    done: {
      key: 'agentStudio.roomV2.memberDone',
      fallback: '已完成',
      tone: 'text-muted-foreground'
    }
  }

/**
 * The shared state glyph, hidden from assistive tech.
 *
 * Why hidden: the row prints the state in words right beside it, so the glyph's own accessible name
 * would be a second, English answer to a question the row has already answered in the active
 * locale. The slot is rendered even when there is no state so that every member's name starts at
 * the same x, and a member the host has never spoken about therefore reads as an unmarked row
 * rather than as a row that failed to load.
 */
/** Elapsed time in a Room turn, refreshed while any member is working. */
function elapsedLabel(since: string, now: number): string | null {
  const started = Date.parse(since)
  if (!Number.isFinite(started)) {
    return null
  }
  const seconds = Math.max(0, Math.floor((now - started) / 1000))
  const minutes = Math.floor(seconds / 60)
  return minutes > 0
    ? translate('agentStudio.roomV2.elapsedMinutes', '{{minutes}} 分 {{seconds}} 秒', {
        minutes,
        seconds: seconds % 60
      })
    : translate('agentStudio.roomV2.elapsedSeconds', '{{seconds}} 秒', { seconds })
}

function useTickWhile(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) {
      return
    }
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

function StatusGlyph({ state }: { state?: AgentStateVisualStatus }): React.JSX.Element {
  return (
    <span aria-hidden className="flex size-3 shrink-0 items-center justify-center">
      {state ? <AgentStateDot state={state} size="md" title={null} /> : null}
    </span>
  )
}

/**
 * What each member of the Room is doing, as one collapsible section of the details pane.
 *
 * Why this lives in the details pane rather than in the conversation header: the header answers
 * "which Room is this and what can I do here", and member state is a question about members. A
 * summary in the header would either repeat this section or become a second place the same count is
 * computed, and the surface must not be able to disagree with itself about the same Agent.
 *
 * Why a list of members rather than one sentence: this is the anchor for the later drill-in to a
 * single Agent's run state and task execution history, which needs a row to drill in from.
 *
 * Why only the two counted states appear in the summary: the reader is asking "is anything
 * happening, and is anything stuck on me". A member whose last report was finished is not holding
 * anything up, and a member that has never reported is listed with no state at all — the host
 * clears nothing when contact is lost, so its silence is not an observation of idleness.
 */
export function RoomMemberStatusPanel({
  roomId,
  members,
  agentById,
  statusByAgentId,
  activityByAgentId,
  onRenewConversation,
  onResend
}: Readonly<{
  /** With a Room, each member row opens to its model and permissions in this Room. */
  roomId?: string
  members: RoomV2Snapshot['members']
  agentById: ReadonlyMap<string, ManagedAgentInstance>
  statusByAgentId: ReadonlyMap<string, AgentStateVisualStatus>
  activityByAgentId?: ReadonlyMap<string, RoomV2MemberActivity>
  /** 「換新會話」 for one member; the row offers it only when given. */
  onRenewConversation?: (agentId: string) => Promise<void>
  /** Sends a failed delivery's message again to the member it failed for. */
  onResend?: (agentId: string, eventId: string) => void
}>): React.JSX.Element {
  const [expanded, setExpanded] = useState<string | null>(null)
  const now = useTickWhile(
    [...(activityByAgentId?.values() ?? [])].some((activity) => activity.state === 'working')
  )
  const summary = summarizeRoomMembers({
    memberIds: members.map((member) => member.agentId),
    statusByAgentId
  })
  return (
    <details open className="shrink-0 border-b px-4 py-2 text-xs" data-room-member-status-section>
      <summary className="cursor-pointer text-muted-foreground">
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span>{translate('agentStudio.roomV2.memberStatus', '成员状态')}</span>
          <span>
            {translate('agentStudio.roomV2.membersCount', '{{count}} 位成员', {
              count: summary.total
            })}
          </span>
          {summary.working > 0 ? (
            <span className="inline-flex items-center gap-1 text-foreground">
              <StatusGlyph state="working" />
              {translate('agentStudio.roomV2.membersWorking', '{{count}} 位正在工作', {
                count: summary.working
              })}
            </span>
          ) : null}
          {summary.attention > 0 ? (
            <span className="inline-flex items-center gap-1 text-agent-question-text">
              <StatusGlyph state="permission" />
              {translate('agentStudio.roomV2.membersAttention', '{{count}} 位需要处理', {
                count: summary.attention
              })}
            </span>
          ) : null}
        </span>
      </summary>
      <ul className="mt-2 space-y-1.5">
        {members.map((member) => {
          const agent = agentById.get(member.agentId)
          const name = roomAgentName(agentById, member.agentId)
          const status = statusByAgentId.get(member.agentId)
          const activity = activityByAgentId?.get(member.agentId)
          const elapsed =
            status === 'working' && activity?.state === 'working'
              ? elapsedLabel(activity.since, now)
              : null
          return (
            <li
              key={member.agentId}
              className="flex items-start gap-2 rounded border px-2 py-1.5"
              data-room-member-status={member.agentId}
            >
              <span className="mt-0.5">
                <StatusGlyph state={status} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  {roomId ? (
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left hover:underline"
                      title={translate('agentStudio.roomV2.memberSessionOpen', '模型与权限')}
                      aria-expanded={expanded === member.agentId}
                      data-room-member-settings={member.agentId}
                      onClick={() =>
                        setExpanded(expanded === member.agentId ? null : member.agentId)
                      }
                    >
                      {name}
                    </button>
                  ) : (
                    <span className="min-w-0 flex-1 truncate" title={name}>
                      {name}
                    </span>
                  )}
                  {status ? (
                    <span className={cn('shrink-0 text-[11px]', STATUS_COPY[status].tone)}>
                      {translate(STATUS_COPY[status].key, STATUS_COPY[status].fallback)}
                      {elapsed ? ` · ${elapsed}` : null}
                    </span>
                  ) : null}
                  {onRenewConversation ? (
                    <RoomMemberRenewButton
                      name={name}
                      disabled={status === 'working'}
                      onRenew={() => onRenewConversation(member.agentId)}
                    />
                  ) : null}
                </div>
                <p className="truncate text-[11px] text-muted-foreground">
                  {agent?.workspacePath ??
                    agent?.workspaceId ??
                    translate('agentStudio.roomV2.workspaceUnknown', '工作区未绑定')}
                </p>
                {activity?.model && activity.modelReportedAt ? (
                  <ReportedModelLabel model={activity.model} at={activity.modelReportedAt} />
                ) : null}
                <RoomMemberAttention activity={activity} onResend={onResend} />
                <AgentGlobalActivity agentId={member.agentId} roomId={roomId} />
                {roomId && expanded === member.agentId ? (
                  <div className="mt-1.5">
                    <RoomMemberSessionControls
                      roomId={roomId}
                      agentId={member.agentId}
                      isWorking={status === 'working'}
                    />
                  </div>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
