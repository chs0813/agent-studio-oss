import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import type { StudioExternalTaskSnapshot } from '../../../../shared/studio-external-task-ticket'
import {
  StudioExternalWritebackRequestSchema,
  type StudioExternalWritebackAttempt,
  type StudioExternalWritebackIntent,
  type StudioExternalWritebackPreview
} from '../../../../shared/studio-external-task-writeback'
function sameIntent(a: StudioExternalWritebackIntent, b: StudioExternalWritebackIntent): boolean {
  return a.kind === 'comment'
    ? b.kind === 'comment' && a.summary === b.summary && a.pullRequestId === b.pullRequestId
    : b.kind === 'set_state' && a.stateId === b.stateId
}
export function writebackSettled(attempt: StudioExternalWritebackAttempt): boolean {
  return (
    attempt.status === 'declined' || (attempt.status === 'confirmed' && Boolean(attempt.receipt))
  )
}
export function useExternalTaskWriteback(ticket: StudioTicket) {
  const draft = useAppStore((state) =>
    state.externalTaskWritebackDrafts.find((entry) => entry.request.ticketId === ticket.ticketId)
  )
  const [source, setSource] = useState<StudioExternalTaskSnapshot | null>(null)
  const [preview, setPreview] = useState<StudioExternalWritebackPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const generation = useRef(0)
  const refresh = useCallback(
    async (reconcile = false): Promise<void> => {
      const read = ++generation.current
      setBusy(true)
      setError(null)
      const api = window.api?.roomV2
      try {
        if (
          !api?.readExternalTaskSource ||
          !api.externalTaskWritebackPreview ||
          !api.reconcileExternalTaskWriteback
        ) {
          throw new Error('external_task_owner_unavailable')
        }
        const results = await Promise.allSettled([
          api.readExternalTaskSource({ ticketId: ticket.ticketId }),
          reconcile
            ? api.reconcileExternalTaskWriteback({ ticketId: ticket.ticketId })
            : api.externalTaskWritebackPreview({ ticketId: ticket.ticketId })
        ])
        if (read !== generation.current) {
          return
        }
        if (results[0].status === 'fulfilled') {
          setSource(results[0].value)
        }
        if (results[1].status === 'fulfilled') {
          setPreview(results[1].value)
        } else {
          setPreview(null)
        }
        const failure = results.find((result) => result.status === 'rejected')
        if (failure?.status === 'rejected') {
          throw failure.reason
        }
      } catch (cause) {
        if (read === generation.current) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      } finally {
        if (read === generation.current) {
          setBusy(false)
        }
      }
    },
    [ticket.ticketId]
  )
  useEffect(() => {
    void refresh()
    return () => {
      generation.current += 1
    }
  }, [refresh, ticket.updatedAt])
  const unresolved = preview?.attempts.some((attempt) => !writebackSettled(attempt)) ?? false
  const canConfigure = Boolean(source && preview && !error && !draft && !unresolved)
  const matched =
    draft &&
    preview?.attempts.find(
      (attempt) =>
        attempt.action.deliveryHash === draft.request.expectedDeliveryHash &&
        sameIntent(attempt.intent, draft.request.action)
    )
  const canConfigureAnother = Boolean(draft && matched && writebackSettled(matched) && !unresolved)
  async function requestApproval(action: StudioExternalWritebackIntent): Promise<void> {
    if (
      !canConfigure ||
      !preview ||
      !ticket.dispatch?.roomId ||
      inFlight.current ||
      useAppStore
        .getState()
        .externalTaskWritebackDrafts.some((entry) => entry.request.ticketId === ticket.ticketId)
    ) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const request = StudioExternalWritebackRequestSchema.parse({
        ticketId: ticket.ticketId,
        roomId: ticket.dispatch.roomId,
        expectedDeliveryHash: preview.deliveryHash,
        action
      })
      useAppStore.getState().rememberExternalTaskWritebackDraft({ request })
      await window.api.roomV2.requestExternalTaskWriteback(request)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  function configureAnother(): void {
    if (canConfigureAnother) {
      useAppStore.getState().forgetExternalTaskWritebackDraft(ticket.ticketId)
    }
  }
  return {
    source,
    preview,
    error,
    busy,
    draft,
    canConfigure,
    canConfigureAnother,
    requestApproval,
    refresh: () => refresh(),
    reconcile: () => refresh(true),
    configureAnother
  }
}
