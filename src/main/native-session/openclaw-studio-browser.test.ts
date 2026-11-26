import { describe, expect, it } from 'vitest'
import { openClawStudioChildEnv, OPENCLAW_STUDIO_NATIVE_BROWSER } from './openclaw-studio-browser'

describe('OpenClaw Studio browser launch', () => {
  it('does not turn the browser off through process env', () => {
    expect(OPENCLAW_STUDIO_NATIVE_BROWSER.deniedByLaunch).toBe(false)
    expect(OPENCLAW_STUDIO_NATIVE_BROWSER.reason).toContain('browser.enabled')
    expect(openClawStudioChildEnv({ KEEP: '1' })).toEqual({
      KEEP: '1',
      OPENCLAW_HIDE_BANNER: '1',
      OPENCLAW_SUPPRESS_NOTES: '1'
    })
  })
})
