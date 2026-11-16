import { useEffect, useState } from 'react'
import { RoomAgentGrantControls } from '@/components/rooms/RoomAgentGrantControls'
import { errorMessage } from '@/components/rooms/use-room-mutation'
import { accessCopy as copy } from '@/i18n/managed-agent-access-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2Snapshot } from '../../../../shared/room-v2-api-types'

export function ManagedAgentRoomGrantPanel({
  agentId,
  roomId,
  onChange
}: {
  agentId: string
  roomId: string
  onChange: () => void
}) {
  const [context, setContext] = useState<{
    snapshot: RoomV2Snapshot
    agents: ManagedAgentInstance[]
  } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    setContext(null)
    setError('')
    void Promise.all([window.api.roomV2.getRoom({ roomId }), window.api.managedAgents.list()]).then(
      ([snapshot, agents]) => {
        if (!cancelled) {
          setContext({ snapshot, agents })
        }
      },
      (cause) => {
        if (!cancelled) {
          setError(errorMessage(cause))
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [roomId])
  if (error) {
    return (
      <p role="alert" className="text-xs text-destructive">
        {error}
      </p>
    )
  }
  if (!context) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {copy('loading')}
      </p>
    )
  }
  const members = context.snapshot.members.filter((member) => member.agentId === agentId)
  return (
    <div data-agent-access-controls={roomId}>
      {!members.some((member) => member.status === 'active') && (
        <p className="text-xs text-muted-foreground">{copy('left')}</p>
      )}
      <RoomAgentGrantControls
        roomId={roomId}
        members={members}
        agents={context.agents}
        disabled={context.snapshot.room.status !== 'active'}
        onChange={onChange}
      />
    </div>
  )
}
