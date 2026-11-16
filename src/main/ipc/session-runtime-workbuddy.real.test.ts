import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listWorkBuddyRuntimeSessions } from './session-runtime-workbuddy'
import { listWorkBuddyDesktopSessions } from '../native-session/workbuddy-desktop-sessions'
import { resolveInstalledWorkBuddyRuntime } from '../native-session/workbuddy-installed-runtime'

const runNative =
  process.platform === 'darwin' && process.env.ORCA_WORKBUDDY_NATIVE_CONTROL_CANARY === '1'

describe.skipIf(!runNative)('installed WorkBuddy session directory', () => {
  it('projects original desktop metadata into Studio without launching a model turn', async () => {
    const runtime = await resolveInstalledWorkBuddyRuntime()
    const original = listWorkBuddyDesktopSessions(join(runtime.providerHome, 'workbuddy.db'), {
      limit: 100
    })
    const rows = await listWorkBuddyRuntimeSessions({ limit: 100 })
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.map((row) => [row.session_id, row.cwd, row.title, row.model])).toEqual(
      original.map((row) => [row.sessionId, row.cwd, row.displayName, row.model])
    )
    expect(rows.every((row) => !('status' in row))).toBe(true)
    expect(
      rows.every(
        (row) =>
          Object.keys(row).sort().join(',') ===
          'agent_id,created_at,cwd,model,modified_at,nativeArchive,session_id,title,transport'
      )
    ).toBe(true)
    await writeFile(
      '/tmp/studio-workbuddy-session-directory-proof-20261010.json',
      JSON.stringify(
        {
          observedAt: new Date().toISOString(),
          originalRowCount: original.length,
          studioRowCount: rows.length,
          originalIdentityAndMetadataPreserved: true,
          executionStatusNotInferred: true,
          modelTurns: 0,
          createdSessions: 0,
          exportedConversationPayloads: 0
        },
        null,
        2
      )
    )
  })
})
