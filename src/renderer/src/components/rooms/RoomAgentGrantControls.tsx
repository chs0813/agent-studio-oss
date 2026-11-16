import { useEffect, useMemo, useRef, useState } from 'react'

import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2GrantPurpose, RoomV2OperatorGrant } from '../../../../shared/room-v2-api-types'
import type { RoomV2Member } from '../../../../shared/room-v2-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { accessCopy as copy } from '@/i18n/managed-agent-access-copy'
import { createIdempotencyKey, errorMessage } from './use-room-mutation'

/** Systems whose Room turns carry Studio's Room tools (Codex, Grok, Claude CLI, Hermes, Antigravity). */
const ROOM_TOOL_SYSTEMS = new Set(['codex', 'grok', 'claude', 'hermes'])

function supportsRoomAgentTools(agent: ManagedAgentInstance | undefined): boolean {
  return agent ? ROOM_TOOL_SYSTEMS.has(agent.system) : false
}

export function RoomAgentGrantControls({
  roomId,
  members,
  agents,
  disabled,
  onChange
}: {
  roomId: string
  members: readonly RoomV2Member[]
  agents: readonly ManagedAgentInstance[]
  disabled: boolean
  onChange?: () => void
}): React.JSX.Element {
  const [grants, setGrants] = useState<readonly RoomV2OperatorGrant[]>([])
  const [busyAgentId, setBusyAgentId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [purposes, setPurposes] = useState<Record<string, RoomV2GrantPurpose>>({})
  const revision = useRef(0)
  const names = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent.displayName])),
    [agents]
  )
  const agentsById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const activeMembers = members.filter((member) => member.status === 'active')

  useEffect(() => {
    const current = ++revision.current
    setGrants([])
    setPurposes({})
    setBusyAgentId(null)
    setLoading(true)
    setError(null)
    void window.api.roomV2.listGrants({ roomId }).then(
      (next) => {
        if (revision.current === current) {
          setGrants(next)
          setLoading(false)
        }
      },
      (cause) => {
        if (revision.current === current) {
          setError(errorMessage(cause))
          setLoading(false)
        }
      }
    )
    return () => {
      revision.current += 1
    }
  }, [roomId])

  const issue = async (agentId: string, purpose: RoomV2GrantPurpose): Promise<void> => {
    if (
      !supportsRoomAgentTools(agentsById.get(agentId)) ||
      !activeMembers.some((member) => member.agentId === agentId)
    ) {
      return
    }
    const current = ++revision.current
    setBusyAgentId(agentId)
    setError(null)
    try {
      await window.api.roomV2.issueGrant({
        roomId,
        agentId,
        maxRoundTrips: 1,
        ...(purpose === 'review_coordination' ? { purpose } : {}),
        idempotencyKey: createIdempotencyKey('room-grant')
      })
      const next = await window.api.roomV2.listGrants({ roomId })
      if (revision.current === current) {
        setGrants(next)
        onChange?.()
      }
    } catch (cause) {
      if (revision.current === current) {
        setError(errorMessage(cause))
      }
    } finally {
      if (revision.current === current) {
        setBusyAgentId(null)
      }
    }
  }

  const revoke = async (grant: RoomV2OperatorGrant): Promise<void> => {
    const current = ++revision.current
    setBusyAgentId(grant.subjectAgentId)
    setError(null)
    try {
      await window.api.roomV2.revokeGrant({ roomId, grantId: grant.grantId })
      const next = await window.api.roomV2.listGrants({ roomId })
      if (revision.current === current) {
        setGrants(next)
        onChange?.()
      }
    } catch (cause) {
      if (revision.current === current) {
        setError(errorMessage(cause))
      }
    } finally {
      if (revision.current === current) {
        setBusyAgentId(null)
      }
    }
  }

  return (
    <section
      className="space-y-2 border-t pt-4"
      aria-label={translate('agentStudio.roomV2.agentPermissions', 'Agent 协作权限')}
    >
      <div className="space-y-1">
        <h3 className="text-sm font-medium">
          {translate('agentStudio.roomV2.agentPermissions', 'Agent 协作权限')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.roomV2.agentPermissionsDescription',
            '明确允许单个 Agent 在此 Room 中发起一次有界协作；权限不会由模型自行创建。'
          )}
        </p>
      </div>
      <div className="space-y-2">
        {activeMembers.map((member) => {
          const grant = grants.find((entry) => entry.subjectAgentId === member.agentId)
          const busy = busyAgentId === member.agentId
          const unavailable = loading || error !== null
          const supportsTools = supportsRoomAgentTools(agentsById.get(member.agentId))
          const purpose = purposes[member.agentId] ?? 'room'
          const coordination =
            grant?.actions?.includes('task.dispatch') ||
            grant?.actions?.includes('workflow.advance')
          return (
            <div
              key={member.agentId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {names.get(member.agentId) ?? member.agentId}
                </p>
                {!supportsTools ? (
                  <p className="text-xs text-muted-foreground">
                    {translate(
                      'agentStudio.roomV2.agentToolsUnsupported',
                      '此 Agent 暂不支持主动发起 Room 协作；仍可接收 Room 投递。'
                    )}
                  </p>
                ) : null}
                {loading ? (
                  <span className="text-xs text-muted-foreground">
                    {translate('agentStudio.roomV2.grantChecking', '正在核对权限…')}
                  </span>
                ) : error ? (
                  <span className="text-xs text-muted-foreground">
                    {translate('agentStudio.roomV2.grantUnavailable', '权限状态不可用')}
                  </span>
                ) : grant ? (
                  <Badge variant="secondary">
                    {coordination
                      ? `${copy('quota')}: ${grant.remainingRoundTrips}/${grant.maxRoundTrips}`
                      : grant.remainingRoundTrips > 0
                        ? translate('agentStudio.roomV2.grantRemaining', '剩余 {{count}} 次', {
                            count: grant.remainingRoundTrips
                          })
                        : translate('agentStudio.roomV2.grantSpent', '已用完')}
                  </Badge>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {translate('agentStudio.roomV2.grantDisabled', '未授权')}
                  </span>
                )}
                {grant?.actions && (
                  <p className="break-words text-xs text-muted-foreground">
                    {copy('grantedActions')}:{' '}
                    {grant.actions.map((action) => copy(action)).join(' · ')}
                  </p>
                )}
                {coordination && (
                  <p className="text-xs text-muted-foreground">{copy('reviewScope')}</p>
                )}
                {grant?.organizationTasks ? (
                  <p className="text-xs text-muted-foreground">
                    {grant.remainingTasks === undefined
                      ? translate('agentStudio.roomV2.ongoingTasks', '任务持续运行，直到撤销授权')
                      : translate('agentStudio.roomV2.remainingTasks', '剩余任务 {{count}} 次', {
                          count: grant.remainingTasks
                        })}
                  </p>
                ) : null}
                {(!grant || (grant.remainingRoundTrips <= 0 && !coordination)) && supportsTools && (
                  <label className="mt-2 block space-y-1 text-xs">
                    <span>{copy('purpose')}</span>
                    <select
                      data-room-grant-purpose={member.agentId}
                      value={purpose}
                      disabled={disabled || busy || unavailable}
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      onChange={(event) => {
                        const value = event.target.value
                        if (value === 'room' || value === 'review_coordination') {
                          setPurposes((current) => ({ ...current, [member.agentId]: value }))
                        }
                      }}
                    >
                      <option value="room">{copy('roomPurpose')}</option>
                      <option value="review_coordination">{copy('reviewPurpose')}</option>
                    </select>
                    {purpose === 'review_coordination' && (
                      <p className="text-muted-foreground">{copy('reviewScope')}</p>
                    )}
                  </label>
                )}
              </div>
              {grant && (grant.remainingRoundTrips > 0 || coordination) ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled || busy || unavailable}
                  onClick={() => void revoke(grant)}
                >
                  {translate('agentStudio.roomV2.revokeGrant', '撤销')}
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={disabled || busy || unavailable || !supportsTools}
                  onClick={() => void issue(member.agentId, purpose)}
                >
                  {purpose === 'review_coordination'
                    ? copy('issueReview')
                    : grant
                      ? translate('agentStudio.roomV2.renewGrant', '重新授权 1 次')
                      : translate('agentStudio.roomV2.issueGrant', '授权 1 次')}
                </Button>
              )}
            </div>
          )
        })}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
