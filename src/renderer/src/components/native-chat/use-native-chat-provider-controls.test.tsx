// @vitest-environment happy-dom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../../../shared/native-session-controls'
import { useNativeChatProviderControls } from './use-native-chat-provider-controls'

const binding: NativeSessionBinding = { agent: 'hermes', sessionId: 'same-session' }

function snapshot(
  model: string,
  category: 'model' | 'mode' = 'model'
): NativeSessionControlsSnapshot {
  return {
    reportedModel: { id: model, source: 'session-configuration' },
    options: [
      {
        id: 'model',
        label: 'Model',
        category,
        valueSource: 'reported',
        transport: 'agent-session',
        settable: true,
        kind: {
          type: 'select',
          currentValue: model,
          choices: [
            { value: 'model-a', label: 'Model A' },
            { value: 'model-b', label: 'Model B' }
          ]
        }
      },
      {
        id: 'permissionMode',
        label: 'Permissions',
        valueSource: 'reported',
        transport: 'agent-session',
        settable: true,
        kind: { type: 'select', currentValue: 'plan', choices: [{ value: 'plan', label: 'Plan' }] }
      }
    ],
    commands: [{ name: 'compact', description: 'Compact' }],
    approvals: [{ id: 'approval-1', title: 'Approve', options: [{ id: 'allow', label: 'Allow' }] }]
  }
}

afterEach(() => cleanup())

describe('native provider controls refresh', () => {
  it.each(['grok', 'opencode', 'workbuddy'])(
    'preserves %s controls without an error on an IPC busy response and restores them after the turn',
    async (agent) => {
      const current = { ...binding, agent }
      const getControls = vi.fn().mockResolvedValue(snapshot('model-a'))
      Object.defineProperty(window, 'api', {
        configurable: true,
        value: { nativeChat: { getControls } }
      })
      const { result } = renderHook(() => useNativeChatProviderControls(current))
      await waitFor(() => expect(result.current.snapshot?.reportedModel?.id).toBe('model-a'))
      getControls.mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'nativeChat:getControls': Error: native_session_busy"
        )
      )
      await act(async () => {
        await result.current.refresh()
      })
      expect(result.current.error).toBeNull()
      expect(result.current.snapshot?.reportedModel?.id).toBe('model-a')
      expect(result.current.snapshot?.options.every((option) => !option.settable)).toBe(true)
      await act(async () => {
        await result.current.refresh()
      })
      expect(result.current.snapshot?.options.every((option) => option.settable)).toBe(true)
    }
  )
  it.each(['model', 'mode'] as const)(
    'invalidates an id=model/category=%s report after a same-session failure and later restores it',
    async (category) => {
      const getControls = vi
        .fn<() => Promise<NativeSessionControlsSnapshot>>()
        .mockResolvedValueOnce(snapshot('model-a', category))
      let changed: ((binding: NativeSessionBinding) => void) | undefined
      Object.defineProperty(window, 'api', {
        configurable: true,
        value: {
          nativeChat: {
            getControls,
            onControlsChanged: (listener: (binding: NativeSessionBinding) => void) => {
              changed = listener
              return vi.fn()
            }
          }
        }
      })

      const { result } = renderHook(() => useNativeChatProviderControls(binding))
      await waitFor(() => expect(result.current.snapshot?.reportedModel?.id).toBe('model-a'))
      const listener = vi.fn()
      act(() => result.current.surface?.subscribe(listener))

      getControls.mockRejectedValueOnce(new Error('model refresh unavailable'))
      act(() => changed?.(binding))
      await waitFor(() => expect(result.current.error).toBe('model refresh unavailable'))

      expect(result.current.snapshot).toMatchObject({
        commands: [{ name: 'compact' }],
        approvals: [{ id: 'approval-1' }]
      })
      expect(result.current.snapshot?.reportedModel).toBeUndefined()
      expect(result.current.snapshot?.options).toEqual([
        expect.objectContaining({
          id: 'model',
          valueSource: 'unknown',
          kind: expect.objectContaining({ currentValue: undefined, choices: expect.any(Array) })
        }),
        expect.objectContaining({
          id: 'permissionMode',
          valueSource: 'reported',
          kind: expect.objectContaining({ currentValue: 'plan' })
        })
      ])
      expect(listener).toHaveBeenLastCalledWith(result.current.snapshot?.options)

      getControls.mockResolvedValueOnce(snapshot('model-b', category))
      act(() => changed?.(binding))
      await waitFor(() => expect(result.current.snapshot?.reportedModel?.id).toBe('model-b'))
      expect(result.current.error).toBeNull()
      expect(result.current.snapshot?.options[0]).toMatchObject({
        valueSource: 'reported',
        kind: { currentValue: 'model-b' }
      })
    }
  )
})

// Each provider reads its own native directory through the same surface.
it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
  're-reads %s native models through the shared menu refresh',
  async (agent) => {
    const currentBinding = { ...binding, agent }
    const getControls = vi
      .fn()
      .mockResolvedValueOnce(snapshot('model-a'))
      .mockResolvedValueOnce(snapshot('model-b'))
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        nativeChat: { getControls }
      }
    })
    const { result } = renderHook(() => useNativeChatProviderControls(currentBinding))
    await waitFor(() => expect(result.current.snapshot?.reportedModel?.id).toBe('model-a'))
    await act(async () => {
      await result.current.surface?.refresh?.()
    })
    expect(result.current.snapshot?.reportedModel?.id).toBe('model-b')
    expect(getControls).toHaveBeenCalledTimes(2)
    expect(getControls).toHaveBeenLastCalledWith(currentBinding)
  }
)

it('uses explicit native refresh only for the model menu, never for control events', async () => {
  const getControls = vi.fn().mockResolvedValue(snapshot('original'))
  const refreshControls = vi.fn().mockResolvedValue(snapshot('fresh'))
  let changed: ((value: NativeSessionBinding) => void) | undefined
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      nativeChat: {
        getControls,
        refreshControls,
        onControlsChanged: (listener: typeof changed) => {
          changed = listener
          return vi.fn()
        }
      }
    }
  })
  const { result } = renderHook(() => useNativeChatProviderControls(binding))
  await waitFor(() => expect(result.current.snapshot?.reportedModel?.id).toBe('original'))
  expect(refreshControls).not.toHaveBeenCalled()
  await act(async () => {
    await result.current.surface?.refresh?.()
  })
  expect(refreshControls).toHaveBeenCalledExactlyOnceWith(binding)
  expect(result.current.snapshot?.reportedModel?.id).toBe('fresh')
  act(() => changed?.(binding))
  await waitFor(() => expect(getControls).toHaveBeenCalledTimes(2))
  expect(refreshControls).toHaveBeenCalledOnce()
})
