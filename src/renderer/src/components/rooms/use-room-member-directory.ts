import { useEffect, useMemo, useState } from 'react'
import type { AiVaultSession } from '../../../../shared/ai-vault-types'
import {
  registerRoomMemberCandidate,
  ROOM_MEMBER_VAULT_SYSTEMS,
  roomMemberCandidates
} from './room-member-candidates'
import { createIdempotencyKey, type useRoomV2Workspace } from './use-room-v2-workspace'

type RoomMemberDirectoryArgs = Pick<
  ReturnType<typeof useRoomV2Workspace>,
  'managedAgents' | 'mutating' | 'setMember' | 'refresh'
> & {
  activeMemberIds: ReadonlySet<string>
  /**
   * Why the caller supplies this instead of the hook inferring it: the directory serves both
   * Room columns and now lives above both, so it outlives the Room surface. Its provider scan is
   * a hundred sessions deep, and spending that on app start for a surface nobody opened is the
   * cost this flag exists to avoid.
   */
  enabled?: boolean
}

export function useRoomMemberDirectory(args: RoomMemberDirectoryArgs) {
  const enabled = args.enabled ?? true
  const [memberToAdd, setMemberToAdd] = useState('')
  const [memberError, setMemberError] = useState<string | null>(null)
  const [discoveredAgents, setDiscoveredAgents] = useState<AiVaultSession[]>([])
  const [discoveringAgents, setDiscoveringAgents] = useState(true)
  const candidates = useMemo(
    () => roomMemberCandidates(args.managedAgents, discoveredAgents),
    [args.managedAgents, discoveredAgents]
  )
  const availableAgents = candidates.filter(
    (candidate) => !candidate.managedAgentId || !args.activeMemberIds.has(candidate.managedAgentId)
  )

  useEffect(() => {
    if (!enabled) {
      return
    }
    let active = true
    void window.api.aiVault
      .listSessions({ limit: 1000, agents: ROOM_MEMBER_VAULT_SYSTEMS })
      .then((result) => {
        if (active) {
          setDiscoveredAgents(result.sessions ?? [])
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setMemberError(cause instanceof Error ? cause.message : String(cause))
        }
      })
      .finally(() => {
        if (active) {
          setDiscoveringAgents(false)
        }
      })
    return () => {
      active = false
    }
  }, [enabled])

  const addMember = async (): Promise<void> => {
    const candidate = availableAgents.find((entry) => entry.key === memberToAdd)
    if (!candidate || args.mutating) {
      return
    }
    setMemberError(null)
    try {
      const agentId = await registerRoomMemberCandidate(candidate)
      await args.setMember({
        agentId,
        present: true,
        idempotencyKey: createIdempotencyKey('room-member-add')
      })
      setMemberToAdd('')
      await args.refresh()
    } catch (cause) {
      setMemberError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return {
    availableAgents,
    memberToAdd,
    setMemberToAdd,
    memberError,
    discoveredAgents,
    discoveringAgents,
    addMember
  }
}
