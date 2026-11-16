// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const storeActions = vi.hoisted(() => ({
  setAgentStatus: vi.fn(),
  markAgentCompletionPaneUnread: vi.fn()
}))

vi.mock('../../store', () => ({
  useAppStore: (selector: (state: typeof storeActions) => unknown) => selector(storeActions)
}))

import {
  useNativeChatPaneActivity,
  type UseNativeChatPaneActivityArgs
} from './use-native-chat-pane-activity'
import { NATIVE_CHAT_PENDING_TURN_KEY, nativeChatPaneTurnKey } from './native-chat-pane-activity'

const base: UseNativeChatPaneActivityArgs = {
  enabled: true,
  paneKey: 'tab-a:leaf-a',
  terminalTabId: 'tab-a',
  agent: 'openclaw',
  sessionStatus: 'working',
  lifecycleState: 'working',
  lifecycleTurnId: 'turn-a',
  existingState: null,
  existingTurnId: null
}

describe('useNativeChatPaneActivity', () => {
  beforeEach(() => vi.clearAllMocks())

  it('wires working and terminal lifecycle into pane status and unread state', () => {
    const { rerender } = renderHook((props) => useNativeChatPaneActivity(props), {
      initialProps: base
    })
    expect(storeActions.setAgentStatus).toHaveBeenLastCalledWith(
      base.paneKey,
      expect.objectContaining({ state: 'working', agentType: 'openclaw' }),
      undefined,
      undefined,
      { tabId: base.terminalTabId }
    )

    rerender({
      ...base,
      sessionStatus: 'ready',
      lifecycleState: 'completed',
      lifecycleTurnId: 'turn-a',
      existingState: 'working',
      existingTurnId: nativeChatPaneTurnKey('turn-a')
    })
    expect(storeActions.setAgentStatus).toHaveBeenLastCalledWith(
      base.paneKey,
      expect.objectContaining({ state: 'done' }),
      undefined,
      undefined,
      { tabId: base.terminalTabId }
    )
    expect(storeActions.markAgentCompletionPaneUnread).toHaveBeenCalledWith(base.paneKey)
  })

  it('does not transfer unread completion across a pane identity switch', () => {
    const { rerender } = renderHook((props) => useNativeChatPaneActivity(props), {
      initialProps: base
    })
    vi.clearAllMocks()

    rerender({
      ...base,
      paneKey: 'tab-b:leaf-b',
      terminalTabId: 'tab-b',
      sessionStatus: 'ready',
      lifecycleState: 'completed',
      lifecycleTurnId: 'turn-new',
      existingState: 'working',
      existingTurnId: nativeChatPaneTurnKey('turn-old')
    })
    expect(storeActions.markAgentCompletionPaneUnread).not.toHaveBeenCalled()
    expect(storeActions.setAgentStatus).toHaveBeenCalledWith(
      base.paneKey,
      expect.objectContaining({
        state: 'done',
        promptInteractionKey: nativeChatPaneTurnKey('turn-a')
      }),
      undefined,
      undefined,
      { tabId: base.terminalTabId }
    )
  })

  it('uses active pane state to close a turn after unmount and remount', () => {
    const first = renderHook(() => useNativeChatPaneActivity(base))
    first.unmount()
    vi.clearAllMocks()

    renderHook(() =>
      useNativeChatPaneActivity({
        ...base,
        sessionStatus: 'ready',
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-a',
        existingState: 'working',
        existingTurnId: nativeChatPaneTurnKey('turn-a')
      })
    )
    expect(storeActions.markAgentCompletionPaneUnread).toHaveBeenCalledWith(base.paneKey)
  })

  it('does not write the same pending state while a working lifecycle lacks a turn id', () => {
    renderHook(() =>
      useNativeChatPaneActivity({
        ...base,
        lifecycleTurnId: null,
        existingState: 'working',
        existingTurnId: NATIVE_CHAT_PENDING_TURN_KEY
      })
    )

    expect(storeActions.setAgentStatus).not.toHaveBeenCalled()
  })

  it('does not notify the external store for a semantically identical projection', () => {
    renderHook(() =>
      useNativeChatPaneActivity({
        ...base,
        lifecycleTurnId: '',
        existingState: 'working',
        existingTurnId: NATIVE_CHAT_PENDING_TURN_KEY
      })
    )

    expect(storeActions.setAgentStatus).not.toHaveBeenCalled()
  })
})
