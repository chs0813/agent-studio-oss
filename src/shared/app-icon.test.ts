import { describe, expect, it } from 'vitest'
import { APP_ICON_OPTIONS, DEFAULT_APP_ICON_ID, normalizeAppIconId } from './app-icon'

describe('Studio app icon preferences', () => {
  it('offers the approved dark and light variants', () => {
    expect(APP_ICON_OPTIONS.map((option) => option.id)).toEqual(['studio-dark', 'studio-light'])
    expect(DEFAULT_APP_ICON_ID).toBe('studio-dark')
    expect(normalizeAppIconId('studio-light')).toBe('studio-light')
  })
  it.each(['classic', 'watercolor', 'blue', 'unknown', null, undefined])(
    'maps legacy or invalid %s to the Studio dark icon',
    (value) => {
      expect(normalizeAppIconId(value)).toBe('studio-dark')
    }
  )
})
