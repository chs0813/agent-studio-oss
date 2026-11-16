import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeOpenClawScanStore } from '../ai-vault/session-scanner-openclaw-sqlite-fixtures'
import {
  resolveOpenClawGatewayKeyForProviderSessionId,
  resolveOpenClawNativeSessionBinding
} from './openclaw-session-identity'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

describe('OpenClaw SQLite session identity', () => {
  it('recovers an exact durable key from a 2026.9.1 ACP provider session id', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'orca-openclaw-identity-'))
    roots.push(stateDir)
    writeOpenClawScanStore(join(stateDir, 'state', 'openclaw.sqlite'), {
      sessionId: 'provider-uuid',
      sessionKey: 'agent:jace:main'
    })
    const agentsDir = join(stateDir, 'agents')

    await expect(
      resolveOpenClawGatewayKeyForProviderSessionId('provider-uuid', agentsDir)
    ).resolves.toEqual({
      sessionId: 'agent:jace:main'
    })
    await expect(
      resolveOpenClawNativeSessionBinding(
        { agent: 'openclaw', sessionId: 'provider-uuid' },
        agentsDir
      )
    ).resolves.toEqual({ agent: 'openclaw', sessionId: 'agent:jace:main' })
  })

  it('fails closed when the provider session id is absent', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'orca-openclaw-identity-missing-'))
    roots.push(stateDir)
    writeOpenClawScanStore(join(stateDir, 'state', 'openclaw.sqlite'))

    await expect(
      resolveOpenClawGatewayKeyForProviderSessionId('missing-provider-id', join(stateDir, 'agents'))
    ).resolves.toBeNull()
  })
})
