import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { nativeAcceptanceMemoryEnv } from './native-acceptance-memory-env.mjs'

describe('deterministic acceptance memory environment', () => {
  it('disables memory without changing the caller environment or agent identity', () => {
    const supplied = {
      PATH: '/fixture/bin',
      AGENT_ID: 'existing-test-agent',
      HINDSIGHT_DISABLED: 'false'
    }
    expect(nativeAcceptanceMemoryEnv(supplied)).toEqual({ ...supplied, HINDSIGHT_DISABLED: 'true' })
    expect(supplied.HINDSIGHT_DISABLED).toBe('false')
  })

  it('preserves an explicitly restricted environment', () => {
    expect(nativeAcceptanceMemoryEnv({})).toEqual({ HINDSIGHT_DISABLED: 'true' })
  })

  it('inherits the host only when no environment was supplied', () => {
    expect(nativeAcceptanceMemoryEnv()).toEqual({ ...process.env, HINDSIGHT_DISABLED: 'true' })
  })

  it('passes the disabled flag to the real child process', () => {
    const result = spawnSync(
      process.execPath,
      ['-e', 'process.stdout.write(process.env.HINDSIGHT_DISABLED)'],
      {
        env: nativeAcceptanceMemoryEnv({}),
        encoding: 'utf8'
      }
    )
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('true')
  })
})
