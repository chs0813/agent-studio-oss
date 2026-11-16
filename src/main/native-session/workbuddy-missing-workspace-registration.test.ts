import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { runProcess } from '../../shared/child-process/run-process'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import { ensureWorkBuddyDesktopSession } from './workbuddy-original-registration'

const ownedDirectories: string[] = []
afterEach(async () => {
  await Promise.all(
    ownedDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  )
})

async function fixture() {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'studio-workbuddy-missing-workspace-test-'))
  )
  ownedDirectories.push(root)
  const cwd = join(root, 'current')
  await mkdir(cwd)
  const binding: NativeSessionBinding = {
    agent: 'workbuddy',
    sessionId: basename(root),
    managedAgentId: 'stable-agent',
    cwd
  }
  const prior: WorkBuddyDesktopSession = {
    sessionId: binding.sessionId,
    cwd: join(root, 'removed'),
    displayName: 'Original conversation',
    model: 'custom-local:agent-gateway-auto',
    effort: 'medium',
    permissionMode: 'default',
    expertId: 'original-expert',
    createdAtMs: 1,
    updatedAtMs: 2,
    lastActivityAtMs: 2,
    deletedAtMs: null,
    desktopStatus: 'completed'
  }
  let indexed = false
  const readSession = vi.fn(() => (indexed ? { ...prior, cwd } : prior))
  const run = vi.fn<typeof runProcess>(async (spec) => {
    const request = JSON.parse(spec.input ?? '{}')
    expect(request.sessionId).toBe(binding.sessionId)
    expect(request.cwd).toBe(cwd)
    expect(request).not.toHaveProperty('model')
    expect(request).not.toHaveProperty('archived')
    indexed = true
    spec.onChildTerminated?.()
    return {
      code: 0,
      signal: null,
      timedOut: false,
      stderr: '',
      stdout: JSON.stringify({ studioWorkBuddyOwner: true, sessionId: binding.sessionId, ok: true })
    }
  })
  return {
    binding,
    cwd,
    prior,
    runtime: {
      executablePath: '/installed/WorkBuddy',
      cliEntryPath: '/installed/cli/bin/codebuddy',
      productConfigPath: '/installed/cli/product.json',
      launchProductConfigPath: '/installed/cli/product.json',
      providerHome: root
    },
    options: { readSession, run, databaseExists: async () => true }
  }
}

it('moves original history and attachments before reopening the same session', async () => {
  const f = await fixture()
  const project = (cwd: string) =>
    cwd
      .replace(/[/\\:]/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-+/g, '-')
  const oldDir = join(f.runtime.providerHome, 'projects', project(f.prior.cwd))
  const nextDir = join(f.runtime.providerHome, 'projects', project(f.cwd))
  await mkdir(join(oldDir, f.binding.sessionId, 'subagents'), { recursive: true })
  const history = `${JSON.stringify({
    type: 'message',
    sessionId: f.binding.sessionId,
    role: 'user',
    content: []
  })}\n`
  await writeFile(join(oldDir, `${f.binding.sessionId}.jsonl`), history)
  await writeFile(join(oldDir, f.binding.sessionId, 'subagents', 'child.jsonl'), 'child')
  f.options.run.mockImplementationOnce(async (spec) => {
    expect(await readFile(join(nextDir, `${f.binding.sessionId}.jsonl`), 'utf8')).toBe(history)
    expect(
      await readFile(join(nextDir, f.binding.sessionId, 'subagents', 'child.jsonl'), 'utf8')
    ).toBe('child')
    f.options.readSession.mockReturnValue({ ...f.prior, cwd: f.cwd })
    spec.onChildTerminated?.()
    return {
      code: 0,
      signal: null,
      timedOut: false,
      stderr: '',
      stdout: JSON.stringify({
        studioWorkBuddyOwner: true,
        sessionId: f.binding.sessionId,
        ok: true
      })
    }
  })
  await ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)
  await expect(readFile(join(oldDir, `${f.binding.sessionId}.jsonl`))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})

it('preserves both stores when a destination transcript already exists', async () => {
  const f = await fixture()
  const project = (cwd: string) =>
    cwd
      .replace(/[/\\:]/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-+/g, '-')
  const oldDir = join(f.runtime.providerHome, 'projects', project(f.prior.cwd))
  const nextDir = join(f.runtime.providerHome, 'projects', project(f.cwd))
  await mkdir(oldDir, { recursive: true })
  await mkdir(nextDir, { recursive: true })
  const file = `${f.binding.sessionId}.jsonl`
  await writeFile(join(oldDir, file), 'original')
  await writeFile(join(nextDir, file), 'other')
  await expect(ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)).rejects.toThrow(
    'workbuddy_history_target_exists'
  )
  expect(await readFile(join(oldDir, file), 'utf8')).toBe('original')
  expect(await readFile(join(nextDir, file), 'utf8')).toBe('other')
  expect(f.options.run).not.toHaveBeenCalled()
})

it('recovers a missing terminal primary workspace through the original owner with the same identity', async () => {
  const f = await fixture()
  await ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)
  expect(f.options.run).toHaveBeenCalledTimes(1)
  expect(f.options.readSession()).toEqual({ ...f.prior, cwd: f.binding.cwd })
  await ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)
  expect(f.options.run).toHaveBeenCalledTimes(1)
})

it('retains the workspace conflict when the original directory still exists', async () => {
  const f = await fixture()
  await mkdir(f.prior.cwd)
  await expect(ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)).rejects.toThrow(
    'binding_conflict'
  )
  expect(f.options.run).not.toHaveBeenCalled()
})

it.each(['working', 'running', 'pending', 'unknown', null])(
  'does not relocate an original session with %s state',
  async (status) => {
    const f = await fixture()
    f.prior.desktopStatus = status
    await expect(ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)).rejects.toThrow(
      'binding_conflict'
    )
    expect(f.options.run).not.toHaveBeenCalled()
  }
)

it('does not relocate an unowned or isolated historical conversation', async () => {
  const f = await fixture()
  for (const binding of [
    { ...f.binding, managedAgentId: undefined },
    { ...f.binding, sourceSessionId: f.binding.sessionId }
  ]) {
    await expect(ensureWorkBuddyDesktopSession(f.runtime, binding, f.options)).rejects.toThrow(
      'binding_conflict'
    )
  }
  expect(f.options.run).not.toHaveBeenCalled()
})

it.each(['missing', 'file'])(
  'requires a current directory rather than a %s target',
  async (target) => {
    const f = await fixture()
    await rm(f.cwd, { recursive: true })
    if (target === 'file') {
      await writeFile(f.cwd, 'not a directory')
    }
    await expect(ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)).rejects.toThrow()
    expect(f.options.run).not.toHaveBeenCalled()
  }
)

it('does not relocate a deleted original conversation', async () => {
  const f = await fixture()
  f.prior.deletedAtMs = 3
  await expect(ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)).rejects.toThrow(
    'binding_conflict'
  )
  expect(f.options.run).not.toHaveBeenCalled()
})

it('does not coalesce a concurrent request for a different workspace', async () => {
  const f = await fixture()
  const first = ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)
  await expect(
    ensureWorkBuddyDesktopSession(f.runtime, { ...f.binding, cwd: '/another/workspace' }, f.options)
  ).rejects.toThrow('original_owner_busy')
  await first
  expect(f.options.run).toHaveBeenCalledTimes(1)
})

it('rejects recovery readback that changes the original model or permissions', async () => {
  const f = await fixture()
  f.options.readSession
    .mockReturnValueOnce(f.prior)
    .mockReturnValue({ ...f.prior, cwd: f.cwd, model: 'unexpected-model' })
  await expect(ensureWorkBuddyDesktopSession(f.runtime, f.binding, f.options)).rejects.toThrow(
    'registration_readback_mismatch'
  )
})
