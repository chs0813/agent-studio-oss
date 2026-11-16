import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'

import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type {
  RoomV2Overview,
  RoomV2MemberActivity,
  RoomV2Snapshot
} from '../../../../shared/room-v2-api-types'
import type { AgentStateVisualStatus } from '@/lib/agent-status'
import { useAppStore } from '@/store'
import { buildRoomMemberStatusById } from './room-member-status'
import type { RoomV2WorkspaceModel } from './room-workspace-types'
import { useRoomMemberDirectory } from './use-room-member-directory'
import { useRoomV2Workspace } from './use-room-v2-workspace'
import { usePendingRoomFocus } from '../studio-ops/studio-pending-room-focus'

type RoomMemberDirectory = ReturnType<typeof useRoomMemberDirectory>

/**
 * Everything the two Room columns read, held once.
 *
 * Why this is a context rather than each column calling the hook: the Room list is the collection
 * column and the Room conversation is the workspace column, and the two are no longer in one
 * component's subtree. Two instances of the workspace model would list Rooms twice, open the saved
 * Room twice, and acknowledge its messages twice — the second acknowledgement clearing unread
 * counts for a Room nobody has read.
 *
 * Why `enabled` is a flag on the provider rather than a condition around it: the provider wraps the
 * whole centre column, which also holds the terminal workbench. Mounting and unmounting it would
 * remount that terminal every time the reader opened or closed the Room area, so the flag turns the
 * work on and off while the element stays where it is.
 */
export type RoomWorkspaceContextValue = Readonly<{
  model: RoomV2WorkspaceModel
  query: string
  setQuery: (query: string) => void
  visibleRooms: readonly RoomV2Overview[]
  createOpen: boolean
  setCreateOpen: (open: boolean) => void
  settingsOpen: boolean
  setSettingsOpen: (open: boolean) => void
  activeMembers: RoomV2Snapshot['members']
  activeMemberIds: ReadonlySet<string>
  agentById: ReadonlyMap<string, ManagedAgentInstance>
  statusByAgentId: ReadonlyMap<string, AgentStateVisualStatus>
  activityByAgentId: ReadonlyMap<string, RoomV2MemberActivity>
  directory: RoomMemberDirectory
}>

const RoomWorkspaceContext = createContext<RoomWorkspaceContextValue | null>(null)

/**
 * Null when no provider is above, which is what a standalone render sees. Callers treat that as
 * "the shell is not hosting this area" rather than as an error.
 */
export function useRoomWorkspace(): RoomWorkspaceContextValue | null {
  return useContext(RoomWorkspaceContext)
}

export function RoomWorkspaceProvider({
  enabled,
  children
}: {
  enabled: boolean
  children: ReactNode
}): React.JSX.Element {
  return <RoomWorkspaceState enabled={enabled}>{children}</RoomWorkspaceState>
}

function RoomWorkspaceState({
  enabled,
  children
}: {
  enabled: boolean
  children: ReactNode
}): React.JSX.Element {
  const model = useRoomV2Workspace({ enabled })
  const roomDirectoryMode = useAppStore((state) => state.roomDirectoryMode)
  const { selectRoom } = model
  const pendingFocus = usePendingRoomFocus()
  const selectedFocus = useRef(pendingFocus)
  useEffect(() => {
    if (
      enabled &&
      pendingFocus &&
      selectedFocus.current !== pendingFocus &&
      pendingFocus.target.roomId
    ) {
      selectedFocus.current = pendingFocus
      selectRoom(pendingFocus.target.roomId)
    }
  }, [enabled, pendingFocus, selectRoom])
  const [query, setQuery] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const visibleRooms = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return model.rooms.filter(({ room }) => {
      return (
        (!roomDirectoryMode || (room.mode ?? 'group') === roomDirectoryMode) &&
        (!needle || room.title.toLocaleLowerCase().includes(needle))
      )
    })
  }, [model.rooms, query, roomDirectoryMode])

  const activeMembers = useMemo(
    () => model.snapshot?.members.filter((member) => member.status === 'active') ?? [],
    [model.snapshot]
  )
  const activeMemberIds = useMemo(
    () => new Set(activeMembers.map((member) => member.agentId)),
    [activeMembers]
  )
  const agentById = useMemo(
    () => new Map(model.managedAgents.map((agent) => [agent.id, agent])),
    [model.managedAgents]
  )
  // Why the Room reads the shared status store instead of asking the host for a Room-specific
  // status: the execution host already owns agent status in one store and every reader subscribes
  // to it. A second source here would be able to disagree with the sidebar about the same Agent.
  const agentStatusByPaneKey = useAppStore((state) => state.agentStatusByPaneKey)
  const privateStatusByAgentId = useMemo(
    () =>
      buildRoomMemberStatusById({
        // Only current members: a removed Agent's messages stay in the timeline, but its state is
        // no longer this Room's business.
        agents: activeMembers.flatMap((member) => {
          const agent = agentById.get(member.agentId)
          return agent ? [agent] : []
        }),
        statusByPaneKey: agentStatusByPaneKey
      }),
    [activeMembers, agentById, agentStatusByPaneKey]
  )
  const activityByAgentId = useMemo(
    () =>
      new Map(
        (model.snapshot?.memberActivity ?? []).map((activity) => [activity.agentId, activity])
      ),
    [model.snapshot]
  )
  // A member's own turn in this Room outranks its private-session report; a finished Room turn
  // only fills in a member the host has said nothing about.
  const statusByAgentId = useMemo(() => {
    const merged = new Map(privateStatusByAgentId)
    for (const activity of activityByAgentId.values()) {
      if (activity.state === 'working') {
        merged.set(activity.agentId, 'working')
      } else if (activity.state === 'attention') {
        merged.set(activity.agentId, 'permission')
      } else if (!merged.has(activity.agentId)) {
        merged.set(activity.agentId, 'done')
      }
    }
    return merged
  }, [activityByAgentId, privateStatusByAgentId])

  const directory = useRoomMemberDirectory({
    managedAgents: model.managedAgents,
    activeMemberIds,
    mutating: model.mutating,
    setMember: model.setMember,
    refresh: model.refresh,
    enabled
  })

  const value = useMemo<RoomWorkspaceContextValue | null>(
    () =>
      enabled
        ? {
            model,
            query,
            setQuery,
            visibleRooms,
            createOpen,
            setCreateOpen,
            settingsOpen,
            setSettingsOpen,
            activeMembers,
            activeMemberIds,
            agentById,
            statusByAgentId,
            activityByAgentId,
            directory
          }
        : null,
    [
      activeMemberIds,
      activeMembers,
      agentById,
      createOpen,
      directory,
      enabled,
      model,
      query,
      settingsOpen,
      statusByAgentId,
      activityByAgentId,
      visibleRooms
    ]
  )

  return <RoomWorkspaceContext.Provider value={value}>{children}</RoomWorkspaceContext.Provider>
}
