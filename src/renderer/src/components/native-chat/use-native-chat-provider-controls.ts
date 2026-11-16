import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../../../shared/native-session-controls'
import { readOnlyNativeSessionControls } from '../../../../shared/native-session-controls'
import {
  isNativeChatModelOption,
  type SessionOptionDescriptor,
  type SessionOptionsSurface
} from '../../../../shared/native-chat-session-options'

function invalidateReportedModel(
  snapshot: NativeSessionControlsSnapshot
): NativeSessionControlsSnapshot {
  return {
    ...snapshot,
    reportedModel: undefined,
    options: snapshot.options.map((option) =>
      isNativeChatModelOption(option)
        ? {
            ...option,
            valueSource: 'unknown',
            kind: { ...option.kind, currentValue: undefined }
          }
        : option
    )
  }
}

export function useNativeChatProviderControls(binding: NativeSessionBinding | null) {
  const [snapshot, setSnapshot] = useState<NativeSessionControlsSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const sequence = useRef(0)
  const current = useRef(binding)
  current.current = binding
  const snapshotRef = useRef<NativeSessionControlsSnapshot | null>(null)
  const listeners = useRef(new Set<(options: SessionOptionDescriptor[]) => void>())
  const publish = useCallback((next: NativeSessionControlsSnapshot | null) => {
    snapshotRef.current = next
    setSnapshot(next)
    if (next) {
      listeners.current.forEach((listener) => listener(next.options))
    }
  }, [])
  const refresh = useCallback(
    async (refreshDirectory = false) => {
      if (!binding || !window.api.nativeChat.getControls) {
        return
      }
      const request = ++sequence.current
      try {
        const next =
          refreshDirectory && window.api.nativeChat.refreshControls
            ? await window.api.nativeChat.refreshControls(binding)
            : await window.api.nativeChat.getControls(binding)
        if (current.current !== binding || request !== sequence.current) {
          return
        }
        publish(next)
        setError(null)
      } catch (failure) {
        if (current.current === binding && request === sequence.current) {
          if (failure instanceof Error && /(?:^|: )native_session_busy$/.test(failure.message)) {
            if (snapshotRef.current) {
              publish(readOnlyNativeSessionControls(snapshotRef.current))
            }
            setError(null)
            return
          }
          if (snapshotRef.current) {
            publish(invalidateReportedModel(snapshotRef.current))
          }
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }
    },
    [binding, publish]
  )
  const refreshDirectory = useCallback(() => refresh(true), [refresh])
  useEffect(() => {
    current.current = binding
    publish(null)
    setError(null)
    if (!binding) {
      return
    }
    void refresh()
    const unsubscribe = window.api.nativeChat.onControlsChanged?.((changed) => {
      if (
        changed.agent === binding.agent &&
        changed.sessionId === binding.sessionId &&
        (!changed.agentInstanceId || changed.agentInstanceId === binding.agentInstanceId)
      ) {
        void refresh()
      }
    })
    const bindingRef = current
    const sequenceRef = sequence
    return () => {
      unsubscribe?.()
      if (bindingRef.current === binding) {
        bindingRef.current = null
      }
      sequenceRef.current++
    }
  }, [binding, publish, refresh])
  const surface = useMemo<SessionOptionsSurface | null>(
    () =>
      binding
        ? {
            getSnapshot: () => snapshot?.options ?? [],
            refresh: refreshDirectory,
            subscribe: (listener) => {
              listeners.current.add(listener)
              return () => listeners.current.delete(listener)
            },
            setOption: async (id, value) => {
              const request = ++sequence.current
              const next = await window.api.nativeChat.setControl(binding, id, value)
              if (current.current === binding && request === sequence.current) {
                publish(next)
              }
              return { snapshot: next.options }
            },
            invokeAction: async () => {
              throw new Error('native_session_control_unsupported')
            }
          }
        : null,
    [binding, publish, refreshDirectory, snapshot]
  )
  return {
    snapshot,
    surface,
    error,
    refresh,
    runCommand: async (command: string, argument?: string) => {
      if (!binding) {
        return
      }
      await window.api.nativeChat.runCommand(binding, command, argument)
      await refresh()
    },
    acknowledgeApproval: async (id: string) => {
      if (binding) {
        await window.api.nativeChat.acknowledgeApproval?.(binding, id)
      }
    },
    respondApproval: async (id: string, option: string) => {
      if (!binding) {
        return
      }
      await window.api.nativeChat.respondApproval(binding, id, option)
      await refresh()
    }
  }
}
