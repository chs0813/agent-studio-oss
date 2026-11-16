import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  installAntigravityAcp,
  readAntigravityAcpAuth,
  resolveAntigravityAcpLaunch,
  resolveAntigravityAcpLaunchSync
} from './antigravity-acp-install'
import type { AntigravityAcpArtifact } from './antigravity-acp-release'

function archive(): { bytes: Buffer; sha256: string } {
  const source = mkdtempSync(join(tmpdir(), 'agy-acp-src-'))
  writeFileSync(join(source, 'agy_acp_server.par'), '#!/bin/sh\n', { mode: 0o755 })
  execFileSync('zip', ['-q', 'server.zip', 'agy_acp_server.par'], { cwd: source })
  const bytes = readFileSync(join(source, 'server.zip'))
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') }
}

function artifact(sha256: string): AntigravityAcpArtifact {
  return { url: 'https://example.test/server.zip', sha256, command: 'agy_acp_server.par', args: [] }
}

const serve = (bytes: Buffer) => async () => new Response(new Uint8Array(bytes))

describe.skipIf(process.platform === 'win32')('installAntigravityAcp', () => {
  it('installs only an archive whose SHA-256 matches the pinned release', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'agy-acp-'))
    const { bytes, sha256 } = archive()
    expect(await resolveAntigravityAcpLaunch(userData, artifact(sha256))).toBeNull()

    await expect(
      installAntigravityAcp(userData, serve(bytes), artifact('0'.repeat(64)))
    ).rejects.toThrow('antigravity_acp_checksum_mismatch')
    expect(resolveAntigravityAcpLaunchSync(userData, artifact(sha256))).toBeNull()

    const launch = await installAntigravityAcp(userData, serve(bytes), artifact(sha256))
    expect(launch.program).toMatch(/antigravity-acp[\\/][\d.]+[\\/]agy_acp_server\.par$/)
    expect(await resolveAntigravityAcpLaunch(userData, artifact(sha256))).toEqual(launch)
    expect(resolveAntigravityAcpLaunchSync(userData, artifact(sha256))).toEqual(launch)
  })

  it('reports a failed download without installing', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'agy-acp-'))
    await expect(
      installAntigravityAcp(
        userData,
        async () => new Response('gone', { status: 404 }),
        artifact('0'.repeat(64))
      )
    ).rejects.toThrow('antigravity_acp_download_failed:404')
    expect(await resolveAntigravityAcpLaunch(userData, artifact('0'.repeat(64)))).toBeNull()
  })
})

describe('readAntigravityAcpAuth', () => {
  it('reads the method the server stored, and null before any sign-in', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-acp-home-'))
    expect(await readAntigravityAcpAuth(home)).toBeNull()
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ auth: { type: 'oauth-personal' } }))
    expect(await readAntigravityAcpAuth(home)).toBe('oauth-personal')
  })
})
