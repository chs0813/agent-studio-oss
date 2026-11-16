import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getRemoteHostPlatform } from '../ssh/ssh-remote-platform'
import { scanRemoteAiVaultSessions } from './remote-session-scanner'
import { MemoryRemoteProvider, jsonLines } from './remote-session-scanner-test-fixtures'
import { scanAiVaultSessions } from './session-scanner'
import { isolatedScanRoots } from './session-scanner-test-fixtures'

const sessionId = '019f0000-1111-7222-8333-444444444444'
const rolloutName = `rollout-2026-07-01T10-00-00-${sessionId}.jsonl`
const transcript = jsonLines([
  { type: 'session_meta', payload: { id: sessionId, cwd: '/repo/app' } },
  {
    type: 'response_item',
    payload: { type: 'message', role: 'user', content: [{ type: 'text', text: 'Archive test' }] }
  }
])
const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('Codex native archive history', () => {
  it.each([true, false])(
    'keeps identity and title through native directory moves (default home %s)',
    async (defaultHome) => {
      const root = await mkdtemp(join(tmpdir(), 'studio-codex-archive-'))
      roots.push(root)
      const home = join(root, 'codex-home')
      const sessionsDir = join(home, 'sessions')
      const archiveDir = join(home, 'archived_sessions')
      await mkdir(sessionsDir, { recursive: true })
      await mkdir(archiveDir, { recursive: true })
      await writeFile(join(sessionsDir, rolloutName), transcript)
      await writeFile(
        join(home, 'session_index.jsonl'),
        jsonLines([{ id: sessionId, thread_name: 'Named thread' }])
      )
      const options = {
        ...isolatedScanRoots(root),
        agents: ['codex'] as const,
        codexSessionsDir: sessionsDir,
        defaultCodexHomeDir: defaultHome ? home : join(root, 'other-home'),
        wslHomeDirs: []
      }
      const expected = {
        sessionId,
        title: 'Named thread',
        codexHome: defaultHome ? null : home,
        executionHostId: 'local'
      }
      const before = await scanAiVaultSessions(options)
      expect(before.sessions).toHaveLength(1)
      expect(before.sessions[0]).toMatchObject({ ...expected, providerArchived: false })
      await rename(join(sessionsDir, rolloutName), join(archiveDir, rolloutName))
      const archived = await scanAiVaultSessions(options)
      expect(archived.sessions).toHaveLength(1)
      expect(archived.sessions[0]).toMatchObject({
        ...expected,
        providerArchived: true,
        filePath: join(archiveDir, rolloutName)
      })
      // Discovery row ids include the file path; the provider thread identity does not.
      expect(archived.sessions[0].sessionId).toBe(before.sessions[0].sessionId)
      expect(archived.sessions[0].resumeCommand).toBe(before.sessions[0].resumeCommand)
      await rename(join(archiveDir, rolloutName), join(sessionsDir, rolloutName))
      expect((await scanAiVaultSessions(options)).sessions[0]).toMatchObject({
        ...expected,
        providerArchived: false
      })
    }
  )

  it.each(['linux-x64', 'win32-x64'] as const)(
    'reads archives from the SSH-owned disk (%s)',
    async (platform) => {
      const provider = new MemoryRemoteProvider()
      const home = platform === 'win32-x64' ? 'C:/Users/Ada' : '/home/ada'
      const codexHome = `${home}/.codex`
      {
        provider.addFile(`${codexHome}/archived_sessions/${rolloutName}`, transcript, 10)
        provider.addFile(
          `${codexHome}/session_index.jsonl`,
          jsonLines([{ id: sessionId, thread_name: 'Remote title' }]),
          11
        )
      }
      const result = await scanRemoteAiVaultSessions({
        provider,
        remoteHome: home,
        executionHostId: 'ssh:archive',
        hostPlatform: getRemoteHostPlatform(platform)
      })
      expect(result.issues).toEqual([])
      expect(result.sessions).toHaveLength(1)
      expect(result.sessions[0]).toMatchObject({
        sessionId,
        title: 'Remote title',
        executionHostId: 'ssh:archive',
        providerArchived: true,
        codexHome: `${home}/.codex`
      })
    }
  )
})
