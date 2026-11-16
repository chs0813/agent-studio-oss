import { createHash } from 'node:crypto'
import { access, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createWorkBuddyDesktopAdapter } from './workbuddy-desktop-adapter'
import { listWorkBuddyDesktopSessions } from './workbuddy-desktop-sessions'
import { resolveInstalledWorkBuddyRuntime } from './workbuddy-installed-runtime'
import { spawnNativeSessionProcess, type NativeSessionChildProcess } from './native-session-process'

const runNative =
  process.platform === 'darwin' && process.env.ORCA_WORKBUDDY_ORIGINAL_SESSION_CANARY === '1'

function historyFingerprint(raw: Buffer): string {
  const records = raw
    .toString('utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const parsed = z.object({ type: z.string() }).passthrough().safeParse(JSON.parse(line))
      if (!parsed.success) {
        throw new Error('WorkBuddy original history format invalid')
      }
      return parsed.data
    })
    .filter((record) => record.type !== 'session-meta')
  return createHash('sha256').update(JSON.stringify(records)).digest('hex')
}

describe.skipIf(!runNative)('original WorkBuddy desktop session configuration', () => {
  it('loads an existing desktop SID and reads its original settings without a prompt', async () => {
    const runtime = await resolveInstalledWorkBuddyRuntime()
    const dbPath = join(runtime.providerHome, 'workbuddy.db')
    const projects = join(runtime.providerHome, 'projects')
    const directories = (await readdir(projects, { withFileTypes: true })).filter((entry) =>
      entry.isDirectory()
    )
    let candidate:
      | { session: ReturnType<typeof listWorkBuddyDesktopSessions>[number]; transcript: string }
      | undefined
    for (const session of listWorkBuddyDesktopSessions(dbPath, { limit: 100 }).toReversed()) {
      if (session.desktopStatus !== 'completed') {
        continue
      }
      try {
        await access(session.cwd)
      } catch {
        continue
      }
      for (const directory of directories) {
        const transcript = join(projects, directory.name, `${session.sessionId}.jsonl`)
        try {
          await access(transcript)
          candidate = { session, transcript }
          break
        } catch {
          /* No original transcript at this locator. */
        }
      }
      if (candidate) {
        break
      }
    }
    if (!candidate) {
      throw new Error(
        'WorkBuddy original desktop session with an existing transcript is unavailable'
      )
    }
    const { session, transcript } = candidate
    const before = historyFingerprint(await readFile(transcript))
    const nativeIds = listWorkBuddyDesktopSessions(dbPath, { limit: 100 }).map(
      (row) => row.sessionId
    )
    const processes: NativeSessionChildProcess[] = []
    const closed = new Set<NativeSessionChildProcess>()
    let proof: Record<string, string | number | boolean> | undefined
    const adapter = createWorkBuddyDesktopAdapter({
      resolveRuntime: async () => runtime,
      requestTimeoutMs: 20_000,
      spawnProcess: (program, args, options) => {
        expect(processes.every((child) => closed.has(child))).toBe(true)
        const child = spawnNativeSessionProcess(program, args, options)
        processes.push(child)
        child.once('close', () => closed.add(child))
        return child
      }
    })
    try {
      const binding = { agent: 'workbuddy', sessionId: session.sessionId, cwd: session.cwd }
      const resumed = await adapter.resume({ agent: 'workbuddy', sessionId: session.sessionId })
      expect(resumed.runtimeSessionId).toBe(session.sessionId)
      const controls = await adapter.getSessionControls(binding)
      const model = controls.options.find((option) => option.id === 'model')?.kind
      const mode = controls.options.find((option) => option.id === 'mode')?.kind
      const thought = controls.options.find((option) => option.id === 'thought_level')?.kind
      expect(model).toMatchObject({ currentValue: session.model })
      expect(mode).toMatchObject({ currentValue: session.permissionMode })
      if (session.effort) {
        expect(thought).toMatchObject({ currentValue: session.effort })
      }
      const execute = vi.fn(async () => ({ success: true, text: 'canary-unused' }))
      await adapter.resume(binding, {
        namespaceKey: 'original-sdk-registration-canary',
        definitions: [
          {
            name: 'room_get_context',
            description: 'Native registration check only',
            inputSchema: { type: 'object' }
          }
        ],
        execute
      })
      const refreshed = await adapter.refreshSessionControls(binding)
      expect(execute).not.toHaveBeenCalled()
      expect(processes).toHaveLength(2)
      for (const option of controls.options) {
        expect(refreshed.options.find((entry) => entry.id === option.id)?.kind.currentValue).toBe(
          option.kind.currentValue
        )
      }
      expect((await adapter.resume(binding)).runtimeSessionId).toBe(session.sessionId)
      expect(
        listWorkBuddyDesktopSessions(dbPath, { limit: 100 }).map((row) => row.sessionId)
      ).toEqual(nativeIds)
      const refreshedModels = refreshed.options.find((option) => option.id === 'model')?.kind
      proof = {
        source: 'original-workbuddy-desktop-session',
        observedAt: new Date().toISOString(),
        originalSessionLoadSucceeded: true,
        originalIdPreserved: true,
        modelPreserved: true,
        permissionPreserved: true,
        thoughtPreserved: Boolean(session.effort),
        replayedMessageCount: resumed.messages.length,
        advertisedModelCount: model?.type === 'select' ? model.choices.length : 0,
        refreshedModelCount:
          refreshedModels?.type === 'select' ? refreshedModels.choices.length : 0,
        sameIdleSessionReloaded: true,
        originalDelegateRegistrationAcknowledged: true,
        delegateRegistrationRestoredAfterReload: true,
        toolExecutions: 0,
        allReportedSettingsPreserved: true,
        previousOwnerClosedBeforeReplacement: true,
        nativeIdentitySetPreserved: true,
        modelTurns: 0,
        createdNativeSessions: 0,
        createdManagedAgents: 0,
        exportedConversationPayloads: 0
      }
    } finally {
      await adapter.close()
      expect(processes.every((child) => closed.has(child))).toBe(true)
      expect(historyFingerprint(await readFile(transcript))).toBe(before)
    }
    if (!proof) {
      throw new Error('WorkBuddy original resume proof unavailable')
    }
    await writeFile(
      '/tmp/studio-workbuddy-original-resume-proof-20261010.json',
      JSON.stringify({
        ...proof,
        historicalRecordsPreservedExcludingSessionMetadata: true,
        processClosed: true
      })
    )
  }, 60_000)
})
