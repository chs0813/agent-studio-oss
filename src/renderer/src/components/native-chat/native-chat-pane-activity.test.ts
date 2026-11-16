import { describe, expect, it } from 'vitest'
import {
  NATIVE_CHAT_PENDING_TURN_KEY,
  nativeChatPaneTurnKey,
  resolveNativeChatPaneActivityTransition
} from './native-chat-pane-activity'

describe('resolveNativeChatPaneActivityTransition', () => {
  it('starts pane activity and binds the provider turn', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: true,
        existingState: 'done',
        existingTurnId: null,
        lifecycleState: 'working',
        lifecycleTurnId: 'turn-a'
      })
    ).toEqual({ status: 'working', markUnread: false })
  })

  it('preserves richer waiting and blocked state for the same turn', () => {
    for (const existingState of ['waiting', 'blocked'] as const) {
      expect(
        resolveNativeChatPaneActivityTransition({
          enabled: true,
          isWorking: true,
          existingState,
          existingTurnId: nativeChatPaneTurnKey('turn-a'),
          lifecycleState: 'working',
          lifecycleTurnId: 'turn-a'
        })
      ).toEqual({ status: null, markUnread: false })
    }
  })

  it('marks unread when the same observed turn reaches terminal lifecycle', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: false,
        existingState: 'working',
        existingTurnId: nativeChatPaneTurnKey('turn-a'),
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-a'
      })
    ).toEqual({ status: 'done', markUnread: true })
  })

  it('does not notify for cold historical terminal lifecycle', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: false,
        existingState: null,
        existingTurnId: null,
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-a'
      })
    ).toEqual({ status: null, markUnread: false })
  })

  it('notifies when the same observed turn ends in an error', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: true,
        existingState: 'working',
        existingTurnId: nativeChatPaneTurnKey('turn-a'),
        lifecycleState: 'working',
        lifecycleTurnId: 'turn-a',
        hasTerminalError: true
      })
    ).toEqual({ status: 'done', markUnread: true })
  })

  it('does nothing outside structured native transport', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: false,
        isWorking: false,
        existingState: 'working',
        existingTurnId: nativeChatPaneTurnKey('turn-a'),
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-a'
      })
    ).toEqual({ status: null, markUnread: false })
  })

  it('closes a remounted turn when pane state carries the same turn id', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: false,
        existingState: 'working',
        existingTurnId: nativeChatPaneTurnKey('turn-a'),
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-a'
      })
    ).toEqual({ status: 'done', markUnread: true })
  })

  it('clears stale active state without unread for a different historical turn', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: false,
        existingState: 'working',
        existingTurnId: nativeChatPaneTurnKey('turn-old'),
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-new'
      })
    ).toEqual({ status: 'done', markUnread: false })
  })

  it('keeps a new working turn live while lifecycle still reports the previous completion', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: true,
        existingState: 'working',
        existingTurnId: nativeChatPaneTurnKey('turn-old'),
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-old'
      })
    ).toEqual({ status: 'working', markUnread: false })
  })

  it('does not rewrite the same pending working state while lifecycle catches up', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: true,
        existingState: 'working',
        existingTurnId: NATIVE_CHAT_PENDING_TURN_KEY,
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-old'
      })
    ).toEqual({ status: null, markUnread: false })
  })

  it('does not rewrite pending when working lifecycle has not assigned a turn id', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: true,
        existingState: 'working',
        existingTurnId: NATIVE_CHAT_PENDING_TURN_KEY,
        lifecycleState: 'working',
        lifecycleTurnId: null
      })
    ).toEqual({ status: null, markUnread: false })
  })

  it('moves a stale observed turn to pending once while a new working turn awaits an id', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: true,
        existingState: 'working',
        existingTurnId: nativeChatPaneTurnKey('turn-old'),
        lifecycleState: 'working',
        lifecycleTurnId: null
      })
    ).toEqual({ status: 'working', markUnread: false })
  })

  it('does not treat an unnamespaced historical key as an observed native turn', () => {
    expect(
      resolveNativeChatPaneActivityTransition({
        enabled: true,
        isWorking: false,
        existingState: 'working',
        existingTurnId: 'turn-a',
        lifecycleState: 'completed',
        lifecycleTurnId: 'turn-a'
      })
    ).toEqual({ status: 'done', markUnread: false })
  })
})
