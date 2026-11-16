import { useCallback, useEffect, useRef, useState } from 'react'

import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2Overview, RoomV2Snapshot } from '../../../../shared/room-v2-api-types'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import {
  cacheSnapshot,
  fetchTimeline,
  readSelectedRoom,
  rememberSelectedRoom,
  snapshotCache,
  timelineCache
} from './room-workspace-cache'
import { useRoomWorkingSnapshotRefresh } from './use-room-working-snapshot-refresh'
import { useRoomListRefresh } from './use-room-list-refresh'
import type { RoomV2WorkspaceModel } from './room-workspace-types'
import { useRoomMutation, errorMessage } from './use-room-mutation'
import { useRoomV2Mutations } from './use-room-v2-mutations'
export { createIdempotencyKey } from './use-room-mutation'

export function useRoomV2Workspace({
  enabled = true
}: { enabled?: boolean } = {}): RoomV2WorkspaceModel {
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [timelineLoading, setTimelineLoading] = useState(false)
  const { mutating, error, setError, runMutation } = useRoomMutation()
  const [rooms, setRooms] = useState<readonly RoomV2Overview[]>([])
  const [managedAgents, setManagedAgents] = useState<readonly ManagedAgentInstance[]>([])
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState<RoomV2Snapshot | null>(null)
  const [events, setEvents] = useState<readonly RoomV2Event[]>([])
  const selectedRoomIdRef = useRef<string | null>(null)
  const loadRevisionRef = useRef(0)
  const bootRevisionRef = useRef(0)
  const overviewRevisionRef = useRef(0)

  const reloadOverviews = useCallback(async (): Promise<readonly RoomV2Overview[]> => {
    const revision = ++overviewRevisionRef.current
    const overviews = await window.api.roomV2.listRooms({ includeArchived: true })
    // Read acknowledgements can finish out of order across room switches.
    if (revision === overviewRevisionRef.current) {
      setRooms(overviews)
    }
    return overviews
  }, [])

  const loadRoom = useCallback(
    async (roomId: string): Promise<void> => {
      selectedRoomIdRef.current = roomId
      setSelectedRoomId(roomId)
      const cachedSnapshot = snapshotCache.get(roomId) ?? null
      const hasTimeline = timelineCache.has(roomId)
      setSnapshot(cachedSnapshot)
      setEvents(timelineCache.events(roomId))
      setTimelineLoading(!hasTimeline)
      setError(null)
      const revision = loadRevisionRef.current + 1
      loadRevisionRef.current = revision
      try {
        const [nextSnapshot, nextEvents] = await Promise.all([
          window.api.roomV2.getRoom({ roomId }),
          fetchTimeline(roomId)
        ])
        if (selectedRoomIdRef.current !== roomId || loadRevisionRef.current !== revision) {
          return
        }
        cacheSnapshot(roomId, nextSnapshot)
        setSnapshot(nextSnapshot)
        setEvents(nextEvents)
        rememberSelectedRoom(roomId)
        const latest = nextEvents.at(-1)?.sequence ?? 0
        if (latest > 0) {
          await window.api.roomV2.markRead({ roomId, sequence: latest })
          await reloadOverviews()
        }
      } catch (cause) {
        if (selectedRoomIdRef.current === roomId && loadRevisionRef.current === revision) {
          setError(errorMessage(cause))
        }
      } finally {
        if (selectedRoomIdRef.current === roomId && loadRevisionRef.current === revision) {
          setTimelineLoading(false)
        }
      }
    },
    [reloadOverviews, setError]
  )

  const refresh = useCallback(async (): Promise<void> => {
    const revision = ++bootRevisionRef.current
    const overviewRevision = ++overviewRevisionRef.current
    setLoading(true)
    setError(null)
    try {
      const [status, overviews, agents] = await Promise.all([
        window.api.roomV2.getStatus(),
        window.api.roomV2.listRooms({ includeArchived: true }),
        window.api.managedAgents.list()
      ])
      if (revision !== bootRevisionRef.current) {
        return
      }
      if (!status.ready) {
        throw new Error(status.errorCode ?? 'room_v2_unavailable')
      }
      setReady(true)
      setManagedAgents(agents)
      // A superseded overview must not restore or clear the newer room selection.
      if (overviewRevision !== overviewRevisionRef.current) {
        return
      }
      setRooms(overviews)
      const current = selectedRoomIdRef.current ?? readSelectedRoom()
      const nextRoomId = overviews.some(
        ({ room }) =>
          room.id === current && (selectedRoomIdRef.current !== null || room.status === 'active')
      )
        ? current
        : (overviews.find(({ room }) => room.status === 'active')?.room.id ??
          overviews[0]?.room.id ??
          null)
      if (nextRoomId) {
        await loadRoom(nextRoomId)
      } else {
        selectedRoomIdRef.current = null
        setSelectedRoomId(null)
        setSnapshot(null)
        setEvents([])
      }
    } catch (cause) {
      if (revision === bootRevisionRef.current) {
        setError(errorMessage(cause))
      }
    } finally {
      if (revision === bootRevisionRef.current) {
        setLoading(false)
      }
    }
  }, [loadRoom, setError])

  // Why the boot is gated rather than left to the mount: the collection column and the
  // conversation column share one instance of this hook, and that instance now lives above both
  // of them — so it outlives the Room surface. Booting on mount would list Rooms and open the
  // saved one on app start, and `loadRoom` acknowledges what it reads, which would clear unread
  // counts for a Room nobody has looked at.
  useEffect(() => {
    if (!enabled) {
      return
    }
    void refresh()
    return () => {
      bootRevisionRef.current += 1
      overviewRevisionRef.current += 1
      selectedRoomIdRef.current = null
      loadRevisionRef.current += 1
    }
  }, [enabled, refresh])

  useEffect(() => {
    const roomId = selectedRoomId
    const subscribeEvents = window.api.roomV2.subscribeEvents
    if (!enabled || !roomId || typeof subscribeEvents !== 'function') {
      return
    }
    return subscribeEvents(roomId, (event) => {
      if (selectedRoomIdRef.current !== roomId) {
        return
      }
      try {
        const nextEvents = timelineCache.merge(roomId, [event], 'append')
        setEvents(nextEvents)
        void window.api.roomV2.markRead({ roomId, sequence: event.sequence }).then(
          () => reloadOverviews(),
          () => undefined
        )
      } catch (cause) {
        setError(errorMessage(cause))
      }
    })
  }, [enabled, reloadOverviews, selectedRoomId, setError])

  const isSelectedRoom = useCallback((roomId: string) => selectedRoomIdRef.current === roomId, [])
  useRoomWorkingSnapshotRefresh(selectedRoomId, snapshot, isSelectedRoom, setSnapshot)
  // Not while booting: a list reload would supersede the boot's own list and its room pick.
  useRoomListRefresh(enabled && ready && !loading, isSelectedRoom, reloadOverviews)

  const { createRoom, updateRoom, duplicateRoom, setMember, appendMessage } = useRoomV2Mutations({
    selectedRoomIdRef,
    loadRoom,
    reloadOverviews,
    runMutation
  })

  const loadOlder = useCallback(async (): Promise<void> => {
    const roomId = selectedRoomIdRef.current
    if (!roomId) {
      return
    }
    const revision = loadRevisionRef.current
    const request = timelineCache.olderRequest(roomId)
    if (!request) {
      return
    }
    const read = timelineCache.beginRead(roomId)
    setTimelineLoading(true)
    try {
      const page = await window.api.roomV2.listEvents(request)
      if (selectedRoomIdRef.current === roomId && loadRevisionRef.current === revision) {
        const nextEvents = timelineCache.mergeRead(roomId, read, page.events, 'prepend')
        setEvents(nextEvents)
      }
    } catch (cause) {
      if (selectedRoomIdRef.current === roomId && loadRevisionRef.current === revision) {
        setError(errorMessage(cause))
      }
    } finally {
      if (selectedRoomIdRef.current === roomId && loadRevisionRef.current === revision) {
        setTimelineLoading(false)
      }
    }
  }, [setError])

  return {
    ready,
    loading,
    timelineLoading,
    mutating,
    error,
    rooms,
    managedAgents,
    selectedRoomId,
    snapshot,
    events,
    selectRoom: (roomId) => {
      void loadRoom(roomId)
    },
    refresh: async () => {
      try {
        await refresh()
      } catch (cause) {
        setError(errorMessage(cause))
      }
    },
    loadOlder,
    createRoom,
    updateRoom,
    duplicateRoom,
    setMember,
    appendMessage,
    clearError: () => setError(null)
  }
}
