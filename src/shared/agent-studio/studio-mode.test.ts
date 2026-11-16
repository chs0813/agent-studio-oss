import { describe, expect, it } from 'vitest'

import { configureStudioRuntimeEnvironment, isStudioMode, STUDIO_MODE_ENV } from './studio-mode'

describe('Studio runtime environment', () => {
  it('defaults to off when the env var is absent', () => {
    expect(isStudioMode({})).toBe(false)
  })

  it('treats any non-"1" value as off so typos never silently enable the gate', () => {
    expect(isStudioMode({ [STUDIO_MODE_ENV]: 'true' })).toBe(false)
    expect(isStudioMode({ [STUDIO_MODE_ENV]: '0' })).toBe(false)
    expect(isStudioMode({ [STUDIO_MODE_ENV]: '' })).toBe(false)
  })

  it('is on only when the env var is exactly "1"', () => {
    expect(isStudioMode({ [STUDIO_MODE_ENV]: '1' })).toBe(true)
  })

  it('enables the bounded Studio read and dispatch surfaces for Finder launches', () => {
    const env: NodeJS.ProcessEnv = {}

    configureStudioRuntimeEnvironment(env)

    expect(env).toMatchObject({
      ORCA_STUDIO_MODE: '1',
      ORCA_TASK_BUS_READ_MODEL: '1',
      ORCA_TASK_BUS_DISPATCH: '1'
    })
  })
})
