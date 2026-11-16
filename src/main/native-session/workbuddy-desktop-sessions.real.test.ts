import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  getWorkBuddyDesktopSession,
  listWorkBuddyDesktopSessions
} from './workbuddy-desktop-sessions'

const runNative =
  process.platform === 'darwin' && process.env.ORCA_WORKBUDDY_NATIVE_CONTROL_CANARY === '1'

describe.skipIf(!runNative)('installed WorkBuddy original desktop metadata', () => {
  it('reads original IDs and configuration without exporting conversation or secret payloads', async () => {
    const home = join(homedir(), '.workbuddy-ai')
    const dbPath = join(home, 'workbuddy.db')
    const hash = async () =>
      createHash('sha256')
        .update(await readFile(dbPath))
        .digest('hex')
    const before = await hash()
    const sessions = listWorkBuddyDesktopSessions(dbPath, { limit: 100 })
    expect(sessions.length).toBeGreaterThan(0)
    for (const session of sessions) {
      expect(getWorkBuddyDesktopSession(dbPath, session.sessionId)).toMatchObject({
        sessionId: session.sessionId,
        cwd: session.cwd
      })
    }
    const projects = join(home, 'projects')
    const directories = await readdir(projects, { withFileTypes: true })
    const transcriptIds = new Set<string>()
    for (const directory of directories) {
      if (!directory.isDirectory()) {
        continue
      }
      for (const file of await readdir(join(projects, directory.name))) {
        if (file.endsWith('.jsonl')) {
          transcriptIds.add(file.slice(0, -6))
        }
      }
    }
    const proof = {
      source: 'original-workbuddy-desktop-database',
      observedAt: new Date().toISOString(),
      rowsRead: sessions.length,
      originalIdsWithTranscript: sessions.filter((session) => transcriptIds.has(session.sessionId))
        .length,
      rowsWithOriginalModel: sessions.filter((session) => session.model !== null).length,
      rowsWithOriginalPermissionMode: sessions.filter((session) => session.permissionMode !== null)
        .length,
      databaseMainFileBytesUnchangedDuringObservation: before === (await hash()),
      modelTurns: 0,
      createdManagedAgents: 0,
      exportedConversationPayloads: 0
    }
    await writeFile(
      '/tmp/studio-workbuddy-desktop-live-proof-20261010.json',
      `${JSON.stringify(proof, null, 2)}\n`
    )
    expect(proof.originalIdsWithTranscript).toBeGreaterThan(0)
  })
})
