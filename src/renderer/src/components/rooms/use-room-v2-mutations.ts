import { roomMessageTargetIds } from '../../../../shared/room-v2-message-targets'
import { useCallback } from 'react'

import type {
  RoomV2CreateRequest,
  RoomV2MemberMutationRequest,
  RoomV2Overview,
  RoomV2UpdateRequest
} from '../../../../shared/room-v2-api-types'
import { cacheSnapshot } from './room-workspace-cache'
import { createIdempotencyKey } from './use-room-mutation'

type RunMutation = <T extends { idempotencyKey?: string }>(
  scope: string,
  payload: T,
  operation: (idempotencyKey: string) => Promise<void>
) => Promise<void>

type Dependencies = Readonly<{
  selectedRoomIdRef: { current: string | null }
  loadRoom: (roomId: string) => Promise<void>
  reloadOverviews: () => Promise<readonly RoomV2Overview[]>
  runMutation: RunMutation
}>

export function useRoomV2Mutations({
  selectedRoomIdRef,
  loadRoom,
  reloadOverviews,
  runMutation
}: Dependencies) {
  const createRoom = useCallback(
    async (request: RoomV2CreateRequest): Promise<string | null> => {
      let roomId: string | null = null
      await runMutation('create', request, async (idempotencyKey) => {
        const created = await window.api.roomV2.createRoom({ ...request, idempotencyKey })
        roomId = created.room.id
        cacheSnapshot(created.room.id, created)
        await reloadOverviews()
        await loadRoom(created.room.id)
      })
      return roomId
    },
    [loadRoom, reloadOverviews, runMutation]
  )

  const updateRoom = useCallback(
    async (request: Omit<RoomV2UpdateRequest, 'roomId'> & { roomId?: string }): Promise<void> => {
      // Why an optional id: list rows archive Rooms other than the open one.
      const roomId = request.roomId ?? selectedRoomIdRef.current
      if (!roomId) {
        return
      }
      const mutation = { ...request, roomId }
      await runMutation('update', mutation, async (idempotencyKey) => {
        const updated = await window.api.roomV2.updateRoom({ ...mutation, idempotencyKey })
        cacheSnapshot(roomId, updated)
        await reloadOverviews()
        if (selectedRoomIdRef.current === roomId) {
          await loadRoom(roomId)
        }
      })
    },
    [loadRoom, reloadOverviews, runMutation, selectedRoomIdRef]
  )

  const duplicateRoom = useCallback(
    async (title: string): Promise<void> => {
      const roomId = selectedRoomIdRef.current
      if (!roomId) {
        return
      }
      const mutation = { roomId, title, idempotencyKey: createIdempotencyKey('duplicate') }
      await runMutation('duplicate', mutation, async (idempotencyKey) => {
        const duplicated = await window.api.roomV2.duplicateRoom({
          roomId,
          title,
          idempotencyKey
        })
        cacheSnapshot(duplicated.room.id, duplicated)
        await reloadOverviews()
        await loadRoom(duplicated.room.id)
      })
    },
    [loadRoom, reloadOverviews, runMutation, selectedRoomIdRef]
  )

  const setMember = useCallback(
    async (request: Omit<RoomV2MemberMutationRequest, 'roomId'>): Promise<void> => {
      const roomId = selectedRoomIdRef.current
      if (!roomId) {
        return
      }
      const mutation = { ...request, roomId }
      await runMutation('member', mutation, async (idempotencyKey) => {
        const updated = await window.api.roomV2.setMember({ ...mutation, idempotencyKey })
        cacheSnapshot(roomId, updated)
        await reloadOverviews()
        if (selectedRoomIdRef.current === roomId) {
          await loadRoom(roomId)
        }
      })
    },
    [loadRoom, reloadOverviews, runMutation, selectedRoomIdRef]
  )

  const appendMessage = useCallback(
    async (body: string, targets: readonly string[] | string = []): Promise<void> => {
      const roomId = selectedRoomIdRef.current
      if (!roomId || !body.trim()) {
        return
      }
      const targetIds = [...new Set(typeof targets === 'string' ? [targets] : targets)].sort()
      const recipients =
        targetIds.length === 1
          ? { targetAgentId: targetIds[0] }
          : targetIds.length
            ? { targetAgentIds: targetIds }
            : {}
      const mutation = {
        roomId,
        body: body.trim(),
        ...recipients,
        idempotencyKey: createIdempotencyKey('message')
      }
      await runMutation('message', mutation, async (idempotencyKey) => {
        const event = await window.api.roomV2.appendMessage({
          roomId,
          body: body.trim(),
          ...recipients,
          idempotencyKey
        })
        // Each recipient retains its own durable wake; retries cannot resend completed targets.
        const deliveries = await Promise.allSettled(
          roomMessageTargetIds(event).map((target) =>
            event.targetAgentIds
              ? window.api.roomV2.deliverMessage(event, target)
              : window.api.roomV2.deliverMessage(event)
          )
        )
        const failed = deliveries.find((delivery) => delivery.status === 'rejected')
        if (failed?.status === 'rejected') {
          throw failed.reason
        }
        if (selectedRoomIdRef.current === roomId) {
          await loadRoom(roomId)
        }
        await reloadOverviews()
      })
    },
    [loadRoom, reloadOverviews, runMutation, selectedRoomIdRef]
  )

  return { createRoom, updateRoom, duplicateRoom, setMember, appendMessage }
}
