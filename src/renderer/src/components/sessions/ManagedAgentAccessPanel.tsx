import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible'
import { accessCopy as copy } from '@/i18n/managed-agent-access-copy'
import {
  usableRoomGrantActions,
  type ManagedAgentAccessSnapshot
} from '../../../../shared/managed-agent-access-types'
import type { RoomV2OperatorGrant } from '../../../../shared/room-v2-api-types'
import { ManagedAgentRoomSessionRetire } from './ManagedAgentRoomSessionRetire'
import { ManagedAgentRoomGrantPanel } from './ManagedAgentRoomGrantPanel'
import { ManagedAgentRuntimeFacts } from './ManagedAgentRuntimeFacts'

function grantStatus(grant: RoomV2OperatorGrant, now: number) {
  if (grant.status !== 'active') {
    return copy(grant.status)
  }
  if (grant.expiresAt && Date.parse(grant.expiresAt) <= now) {
    return copy('expired')
  }
  if (grant.notBefore && Date.parse(grant.notBefore) > now) {
    return copy('future')
  }
  if (grant.remainingRoundTrips <= 0) {
    return copy('exhausted')
  }
  return copy('active')
}

export function ManagedAgentAccessPanel({
  agentId,
  access,
  loading,
  onRefresh
}: {
  agentId: string
  access?: ManagedAgentAccessSnapshot
  loading: boolean
  onRefresh: () => void
}) {
  const [managedRoomId, setManagedRoomId] = useState<string | null>(null)
  const agent = access?.agents.find((entry) => entry.agentId === agentId)
  const capabilities = agent?.capabilities
  const now = Date.parse(access?.observedAt ?? '')
  return (
    <section className="space-y-3 border-t border-border pt-4" data-agent-access>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{copy('title')}</h2>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={loading}
          data-agent-access-refresh
          onClick={onRefresh}
        >
          {copy('refresh')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{copy('help')}</p>
      {!agent ? (
        <p className="text-sm text-muted-foreground">{copy('unavailable')}</p>
      ) : (
        <>
          <div className="space-y-2 text-xs" data-agent-access-workspace>
            <h3 className="font-medium">{copy('workspaceTitle')}</h3>
            {!agent.workspace ? (
              <p className="text-muted-foreground">{copy('unknown')}</p>
            ) : (
              <dl className="space-y-2">
                <div>
                  <dt>{copy('workspaceId')}</dt>
                  <dd className="break-all font-mono text-muted-foreground">
                    {agent.workspace.id}
                  </dd>
                </div>
                <div>
                  <dt>{copy('workspacePath')}</dt>
                  <dd className="break-all font-mono text-muted-foreground">
                    {agent.workspace.path ?? copy('floatingWorkspace')}
                  </dd>
                </div>
                <div>
                  <dt>{copy('workspaceProject')}</dt>
                  <dd className="break-all text-muted-foreground" data-agent-workspace-project>
                    {agent.workspace.project
                      ? `${agent.workspace.project.displayName} · ${agent.workspace.project.id}`
                      : copy('unknown')}
                  </dd>
                </div>
                <div>
                  <dt>{copy('projectMembership')}</dt>
                  <dd className="break-all text-muted-foreground" data-agent-project-membership>
                    {copy(
                      agent.workspace.projectMembership === 'member'
                        ? 'projectMember'
                        : agent.workspace.projectMembership === 'not-member'
                          ? 'projectNotMember'
                          : agent.workspace.projectMembership === 'not-project-scoped'
                            ? 'noProjectScope'
                            : agent.workspace.projectMembership === 'unconfirmed'
                              ? 'projectMembershipUnknown'
                              : 'projectMembershipMissing'
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{copy('workspaceHost')}</dt>
                  <dd className="break-all text-muted-foreground" data-agent-workspace-host>
                    {agent.workspace.hostId === 'local'
                      ? copy('localHost')
                      : (agent.workspace.hostId ?? copy('unknown'))}
                  </dd>
                </div>
              </dl>
            )}
            <p className="text-muted-foreground">{copy('workspaceScope')}</p>
            <p className="text-muted-foreground">{copy('nativePolicy')}</p>
          </div>
          <div className="space-y-2 text-xs" data-agent-host-policy>
            <h3 className="font-medium">{copy('bridgePolicy')}</h3>
            {!agent.hostPolicy ? (
              <p className="text-muted-foreground">{copy('unknown')}</p>
            ) : (
              <>
                <dl className="space-y-2">
                  <div>
                    <dt>{copy('generalApproval')}</dt>
                    <dd className="text-muted-foreground">
                      {copy(agent.hostPolicy.generalApproval)}
                    </dd>
                  </div>
                  <div>
                    <dt>{copy('toolBridge')}</dt>
                    <dd className="text-muted-foreground">{copy(agent.hostPolicy.toolBridge)}</dd>
                  </div>
                  <div>
                    <dt>{copy('sandboxOverride')}</dt>
                    <dd className="text-muted-foreground">
                      {copy(agent.hostPolicy.sandboxOverride ?? 'nativeSandbox')}
                    </dd>
                  </div>
                </dl>
                <p className="text-muted-foreground">{copy('bridgePolicyScope')}</p>
              </>
            )}
          </div>
          <ManagedAgentRuntimeFacts facts={agent.runtimeFacts} />
          <h3 className="text-xs font-medium">{copy('capabilities')}</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            {(['createSession', 'send', 'resume', 'abort', 'history'] as const).map((key) => (
              <div key={key} className="flex flex-wrap justify-between gap-1">
                <dt>{copy(key)}</dt>
                <dd className="text-muted-foreground">
                  {!capabilities
                    ? copy('unknown')
                    : copy(
                        (
                          key === 'history'
                            ? capabilities.history === 'incremental'
                            : capabilities[key]
                        )
                          ? 'yes'
                          : 'no'
                      )}
                </dd>
              </div>
            ))}
          </dl>
          <h3 className="text-xs font-medium">{copy('rooms')}</h3>
          {!access?.roomAuthorityAvailable ? (
            <p className="text-xs text-muted-foreground">{copy('unknown')}</p>
          ) : !agent.rooms.length ? (
            <p className="text-xs text-muted-foreground">{copy('empty')}</p>
          ) : (
            agent.rooms.map((room) => (
              <div
                key={room.roomId}
                className="space-y-2 rounded-md border border-border p-3"
                data-agent-access-room={room.roomId}
              >
                <p className="break-words text-sm font-medium">{room.title}</p>
                <p className="text-xs text-muted-foreground">
                  {copy(room.memberStatus === 'active' ? 'member' : 'left')}
                  {room.roomStatus === 'archived' ? ` · ${copy('archived')}` : ''}
                </p>
                {room.sessionDirectoryKept ? (
                  <p className="break-all text-xs text-muted-foreground" data-agent-session-kept>
                    {copy('sessionKept')}: {room.sessionDirectoryKept}
                  </p>
                ) : null}
                <Collapsible>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm">
                      {copy('roomRuntimeTitle')}
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-2">
                    <ManagedAgentRuntimeFacts facts={room.runtimeFacts} scope="room" />
                  </CollapsibleContent>
                </Collapsible>
                {room.sessionRetirable ? (
                  <ManagedAgentRoomSessionRetire
                    agentId={agentId}
                    roomId={room.roomId}
                    disabled={loading}
                    onChange={onRefresh}
                  />
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    loading || room.roomStatus !== 'active' || room.memberStatus !== 'active'
                  }
                  aria-expanded={managedRoomId === room.roomId}
                  data-agent-access-manage={room.roomId}
                  onClick={() =>
                    setManagedRoomId(managedRoomId === room.roomId ? null : room.roomId)
                  }
                >
                  {copy(managedRoomId === room.roomId ? 'closeManagement' : 'manage')}
                </Button>
                {managedRoomId === room.roomId && (
                  <ManagedAgentRoomGrantPanel
                    key={`${agentId}:${room.roomId}`}
                    agentId={agentId}
                    roomId={room.roomId}
                    onChange={onRefresh}
                  />
                )}
                {!room.grants.length ? (
                  <p className="text-xs text-muted-foreground">{copy('noGrant')}</p>
                ) : (
                  room.grants.map((grant) => {
                    const actions = usableRoomGrantActions(room, grant, now)
                    return (
                      <div
                        key={grant.grantId}
                        className="space-y-1 text-xs"
                        data-agent-access-grant={grant.grantId}
                      >
                        <p>
                          {grantStatus(grant, now)} · {copy('quota')}: {grant.remainingRoundTrips}/
                          {grant.maxRoundTrips}
                        </p>
                        <p className="break-words text-muted-foreground">
                          {!grant.actions
                            ? copy('missingActions')
                            : actions.length
                              ? actions.map((action) => copy(action)).join(' · ')
                              : copy('noActions')}
                        </p>
                        {grant.expiresAt && (
                          <p className="break-words text-muted-foreground">
                            {copy('expires')}: {grant.expiresAt}
                          </p>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            ))
          )}
          <p className="text-xs text-muted-foreground">{copy('scope')}</p>
        </>
      )}
      <p className="text-xs text-muted-foreground">{copy('other')}</p>
      {access && (
        <p className="break-words text-xs text-muted-foreground">
          {copy('observed')}: {access.observedAt}
        </p>
      )}
    </section>
  )
}
