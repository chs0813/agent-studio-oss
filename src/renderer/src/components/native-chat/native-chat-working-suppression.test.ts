import { describe, expect, it } from 'vitest'
import {
  nativeChatWorkingEpoch,
  shouldClearNativeChatWorkingSuppression,
  shouldShowNativeChatWorking
} from './native-chat-working-suppression'

describe('native chat working suppression', () => {
  it('hides stale working state after a user interrupt', () => {
    expect(
      shouldShowNativeChatWorking({
        isConversation: true,
        working: true,
        interrupted: true
      })
    ).toBe(false)
  })

  it('shows working before an interrupt', () => {
    expect(
      shouldShowNativeChatWorking({
        isConversation: true,
        working: true,
        interrupted: false
      })
    ).toBe(true)
  })

  it('clears suppression after reconciled working clears', () => {
    expect(shouldClearNativeChatWorkingSuppression({ working: true })).toBe(false)
    expect(shouldClearNativeChatWorkingSuppression({ working: false })).toBe(true)
  })

  it('clears suppression when a newer working epoch starts while interrupted', () => {
    expect(
      shouldClearNativeChatWorkingSuppression({
        working: true,
        interrupted: true,
        workingEpoch: 20,
        previousWorkingEpoch: 10
      })
    ).toBe(true)
    expect(
      shouldClearNativeChatWorkingSuppression({
        working: true,
        interrupted: true,
        workingEpoch: 10,
        previousWorkingEpoch: 10
      })
    ).toBe(false)
  })

  it('treats the next queued prompt after Stop as a new generation without a hook', () => {
    // Stop on prompt A (queue start 10), then prompt B (queued at 30) starts with no idle gap.
    const before = nativeChatWorkingEpoch(null, 10)
    const after = nativeChatWorkingEpoch(null, 30)
    expect(
      shouldClearNativeChatWorkingSuppression({
        working: true,
        interrupted: true,
        workingEpoch: after,
        previousWorkingEpoch: before
      })
    ).toBe(true)
  })

  it('takes the later of the hook and queue starts', () => {
    expect(nativeChatWorkingEpoch(50, 30)).toBe(50)
    expect(nativeChatWorkingEpoch(20, 30)).toBe(30)
    expect(nativeChatWorkingEpoch(null, null)).toBeNull()
  })
})
