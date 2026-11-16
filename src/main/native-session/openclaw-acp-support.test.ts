import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveOpenClawLaunch } from './openclaw-acp-support'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('resolveOpenClawLaunch', () => {
  it('preserves an explicit command for injected and isolated runtimes', () => {
    expect(resolveOpenClawLaunch('openclaw-test')).toEqual({
      command: 'openclaw-test',
      argsPrefix: []
    })
  })

  it('uses the configured command before service discovery', () => {
    vi.stubEnv('OPENCLAW_COMMAND', '/configured/openclaw')
    expect(resolveOpenClawLaunch(undefined, '/missing')).toEqual({
      command: '/configured/openclaw',
      argsPrefix: []
    })
  })

  it('routes production launches through the installed env and secret wrappers', () => {
    vi.stubEnv('OPENCLAW_COMMAND', '')
    const root = mkdtempSync(join(tmpdir(), 'openclaw-service-env-'))
    const envWrapper = join(root, 'ai.openclaw.gateway-env-wrapper.sh')
    const envFile = join(root, 'ai.openclaw.gateway.env')
    const secretsWrapper = join(root, 'agent-secrets-wrapper.sh')
    for (const file of [envWrapper, envFile, secretsWrapper]) {
      writeFileSync(file, '')
      chmodSync(file, 0o700)
    }

    expect(resolveOpenClawLaunch(undefined, root)).toEqual({
      command: envWrapper,
      argsPrefix: [envFile, secretsWrapper]
    })
  })
})
