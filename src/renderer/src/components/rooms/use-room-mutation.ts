import { useCallback, useRef, useState } from 'react'

export function useRoomMutation() {
  const [mutating, setMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mutationRef = useRef(false)
  const pendingIntentsRef = useRef(new Map<string, { key: string; stateSlot: string | null }>())

  const runMutation = useCallback(
    async <T extends { idempotencyKey?: string }>(
      scope: string,
      payload: T,
      operation: (idempotencyKey: string) => Promise<void>
    ): Promise<void> => {
      if (mutationRef.current) {
        throw new Error('room_mutation_in_progress')
      }
      const { idempotencyKey: proposedKey, ...intent } = payload
      const signature = JSON.stringify({ scope, intent })
      const state = intent as { roomId?: string; agentId?: string }
      const stateSlot =
        scope === 'member'
          ? JSON.stringify([scope, state.roomId, state.agentId])
          : scope === 'update'
            ? JSON.stringify([scope, state.roomId])
            : null
      const pending = pendingIntentsRef.current
      // Failed intents retain their key through user retries, including lost IPC
      // acknowledgements. Bound retained failures instead of silently evicting keys.
      if (!pending.has(signature) && pending.size >= 32) {
        setError('room_pending_retry_limit')
        throw new Error('room_pending_retry_limit')
      }
      const key = pending.get(signature)?.key ?? proposedKey ?? createIdempotencyKey(scope)
      pending.set(signature, { key, stateSlot })
      mutationRef.current = true
      setMutating(true)
      setError(null)
      try {
        await operation(key)
        pending.delete(signature)
        // A successful newer state mutation supersedes uncertain earlier intents
        // for that same membership/settings slot. A later action is not a retry.
        if (stateSlot) {
          for (const [pendingSignature, value] of pending) {
            if (value.stateSlot === stateSlot) {
              pending.delete(pendingSignature)
            }
          }
        }
      } catch (cause) {
        setError(errorMessage(cause))
        throw cause
      } finally {
        mutationRef.current = false
        setMutating(false)
      }
    },
    []
  )

  return { mutating, error, setError, runMutation }
}

export function createIdempotencyKey(scope: string): string {
  return `${scope}:${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
