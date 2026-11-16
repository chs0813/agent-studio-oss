import { describe, expect, it } from 'vitest'
import { SettingsUpdate } from './rpc-contract/client-settings-params'
import {
  isNativeSessionAdapterEnabled,
  normalizeDisabledNativeSessionAdapters
} from './disabled-native-session-adapters'

describe('native adapter availability settings', () => {
  it('uses the existing settings RPC boundary without discarding other valid disabled ids', () => {
    expect(
      SettingsUpdate.parse({
        disabledNativeSessionAdapters: ['workbuddy', null, 'workbuddy', 'future-provider']
      })
    ).toMatchObject({ disabledNativeSessionAdapters: ['workbuddy', 'future-provider'] })
  })
  it('keeps valid future adapter ids and does not lose disabled providers to one malformed entry', () => {
    expect(
      normalizeDisabledNativeSessionAdapters([
        'workbuddy',
        null,
        'workbuddy',
        'future-provider',
        ' ',
        ' codex',
        1
      ])
    ).toEqual(['workbuddy', 'future-provider'])
  })
  it.each([undefined, null, true, {}, 'workbuddy'])(
    'preserves default availability for absent or invalid legacy settings %s',
    (input) => {
      expect(normalizeDisabledNativeSessionAdapters(input)).toEqual([])
      expect(isNativeSessionAdapterEnabled('workbuddy', input)).toBe(true)
    }
  )
  it('selects availability by native adapter id without treating WorkBuddy as a terminal agent', () => {
    expect(isNativeSessionAdapterEnabled('workbuddy', ['workbuddy'])).toBe(false)
    expect(isNativeSessionAdapterEnabled('codex', ['workbuddy'])).toBe(true)
  })
})
