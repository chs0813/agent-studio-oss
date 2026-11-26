import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AntigravityAcpService } from './antigravity-acp-service'
import { AntigravityAccountStore } from './antigravity-account-store'

function service(userData: string, fetchArchive: (url: string) => Promise<Response>) {
  const store = new AntigravityAccountStore(join(userData, 'accounts'), join(userData, 'home'))
  return new AntigravityAcpService(userData, fetchArchive, store, async () => new Response('{}'))
}

describe('AntigravityAcpService.upgradeEarlierInstall', () => {
  it('does nothing when no earlier release was ever installed', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'agy-acp-upgrade-'))
    const fetchArchive = vi.fn(async () => new Response('gone', { status: 404 }))
    expect(await service(userData, fetchArchive).upgradeEarlierInstall()).toBe(false)
    expect(fetchArchive).not.toHaveBeenCalled()
  })

  it('tries the pinned release when an earlier one exists, and keeps it if that fails', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'agy-acp-upgrade-'))
    const earlier = join(userData, 'agent-runtimes', 'antigravity-acp', '0.0.1')
    mkdirSync(earlier, { recursive: true })
    const fetchArchive = vi.fn(async () => new Response('gone', { status: 404 }))
    expect(await service(userData, fetchArchive).upgradeEarlierInstall()).toBe(false)
    expect(fetchArchive).toHaveBeenCalledOnce()
    expect(existsSync(earlier)).toBe(true)
  })
})
