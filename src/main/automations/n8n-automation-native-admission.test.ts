import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installFakeAppEnvironment } from '../../../config/scripts/vitest-host-ports-setup'
import {
  createN8nAutomationRuntimeFixture,
  n8nAutomationFixtureRef
} from './n8n-automation-runtime.fixture'
import { N8nAutomationNativeAdmission } from './n8n-automation-native-admission'
import { createN8nAutomationWorkspaceOwner } from './n8n-automation-workspaces'
import type { N8nReviewTaskWorkspaceRuntime } from '../workflow-n8n/n8n-review-task-worktree-owner'
import type { AutomationNativePreparation } from '../../shared/automation-native-preparation'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'

const state = { directory: '' }
vi.mock('electron', () => ({
  app: { getPath: () => state.directory },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (v: string) => Buffer.from(v),
    decryptString: (v: Buffer) => v.toString()
  }
}))
beforeEach(() => {
  state.directory = realpathSync(mkdtempSync(join(tmpdir(), 'studio-automation-native-admission-')))
  installFakeAppEnvironment({ getPath: () => state.directory })
})
afterEach(() => {
  rmSync(state.directory, { recursive: true, force: true })
  vi.restoreAllMocks()
})

async function fixture() {
  const f = await createN8nAutomationRuntimeFixture()
  f.runs.updateRun({
    runId: f.run.id,
    status: 'dispatched',
    sessionKind: 'workflow',
    n8nExecution: {
      ...n8nAutomationFixtureRef,
      executionId: '17'
    }
  })
  const request = {
    executionId: '17',
    engineConnectionId: n8nAutomationFixtureRef.engineConnectionId,
    nodeId: 'agent-node',
    requestId: 'first',
    managedAgentId: 'existing',
    text: 'Run task',
    automationOrigin: {
      intentId: f.run.id,
      workflowId: n8nAutomationFixtureRef.workflowId,
      versionId: n8nAutomationFixtureRef.version
    }
  }
  const sourceBinding = {
    agent: 'workbuddy',
    managedAgentId: 'existing',
    sessionId: 'original-session',
    cwd: '/default'
  }
  const adapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.workbuddyAcp,
    createSession: vi.fn(async () => ({ runtimeSessionId: 'child', providerSessionId: 'child' })),
    ensureCreatedSession: vi.fn(async () => {}),
    resume: vi.fn(),
    send: vi.fn(),
    abort: vi.fn(),
    onEvent: vi.fn(() => () => undefined),
    close: vi.fn()
  } satisfies NativeSessionAdapter
  const workspace = vi.fn(async () => ({
    workspaceId: 'wt1',
    cwd: '/selected',
    executionHostId: 'local'
  }))
  const load = () => {
    const run = f.store.listAutomationRuns(f.automation.id).find((value) => value.id === f.run.id)
    return run ? { automation: f.automation, run } : null
  }
  const deps = {
    load,
    sourceBinding: vi.fn(async () => sourceBinding),
    workspace,
    save: async (runId: string, nativePreparation: AutomationNativePreparation) => {
      const current = f.store
        .listAutomationRuns(f.automation.id)
        .find((value) => value.id === runId)
      if (!current) {
        throw new Error('missing run')
      }
      f.store.updateAutomationRun({ runId, status: current.status, nativePreparation })
      f.store.flushOrThrow()
    },
    adapters: new Map([['workbuddy', adapter]])
  }
  return {
    ...f,
    currentStore: () => f.store,
    load,
    request,
    sourceBinding,
    adapter,
    workspace,
    deps,
    owner: new N8nAutomationNativeAdmission(deps)
  }
}

describe('original n8n automation native admission', () => {
  it('creates a child in the frozen selected workspace without changing or sending through the source', async () => {
    const f = await fixture()
    const original = structuredClone(f.sourceBinding)
    expect(await f.owner.prepare(f.request)).toMatchObject({
      sessionId: 'child',
      cwd: '/selected',
      sourceSessionId: 'original-session'
    })
    expect(f.sourceBinding).toEqual(original)
    expect(f.adapter.send).not.toHaveBeenCalled()
    expect(f.load()?.run.nativePreparation?.tasks[0]?.creation.state).toBe('ready')
  })

  it('reuses a durable child after registration failed and the store reopened', async () => {
    const f = await fixture()
    f.adapter.ensureCreatedSession.mockRejectedValueOnce(new Error('registration_failed'))
    await expect(f.owner.prepare(f.request)).rejects.toThrow('registration_failed')
    f.reload()
    const owner = new N8nAutomationNativeAdmission(f.deps)
    expect(await owner.prepare(f.request)).toMatchObject({ sessionId: 'child' })
    expect(f.adapter.createSession).toHaveBeenCalledTimes(1)
  })

  it('refuses a different published version before creating a provider session', async () => {
    const f = await fixture()
    await expect(
      f.owner.prepare({
        ...f.request,
        automationOrigin: {
          ...f.request.automationOrigin,
          versionId: 'another-version'
        }
      })
    ).rejects.toThrow('n8n_automation_run_identity_mismatch')
    expect(f.adapter.createSession).not.toHaveBeenCalled()
  })

  it('stops before provider creation if the original run closes during workspace setup', async () => {
    const f = await fixture()
    const owner = new N8nAutomationNativeAdmission({
      ...f.deps,
      waitForSetup: async () => {
        f.runs.updateRun({ runId: f.run.id, status: 'dispatch_failed', error: 'canceled' })
      }
    })
    await expect(owner.prepare(f.request)).rejects.toThrow('n8n_automation_run_closed')
    expect(f.adapter.createSession).not.toHaveBeenCalled()
    expect(f.load()?.run.status).toBe('dispatch_failed')
  })

  it('keeps retained runs without new preparation metadata on their original binding path', async () => {
    const f = await fixture()
    const record = f.load()!
    const owner = new N8nAutomationNativeAdmission({
      ...f.deps,
      load: () => ({
        ...record,
        run: { ...record.run, nativePreparation: undefined }
      })
    })
    expect(await owner.prepare(f.request)).toBeUndefined()
    expect(f.adapter.createSession).not.toHaveBeenCalled()
  })
})

async function workspaceFixture() {
  const f = await fixture()
  const repo = f.store.getRepo('r1')!
  let child:
    | { id: string; repoId: string; branch: string; comment: string; isArchived?: boolean }
    | undefined
  const create = vi.fn<N8nReviewTaskWorkspaceRuntime['createManagedWorktree']>(async (request) => {
    child = {
      id: 'r1::child',
      repoId: 'r1',
      branch: `refs/heads/${request.branchNameOverride}`,
      comment: request.comment!
    }
    return { worktree: child }
  })
  const list = vi.fn<N8nReviewTaskWorkspaceRuntime['listDetectedManagedWorktrees']>(async () => ({
    worktrees: child ? [child] : [],
    repoId: 'r1',
    authoritative: true
  }))
  const query = vi.fn<N8nReviewTaskWorkspaceRuntime['showManagedTerminalWorkspace']>(
    async (selector) => ({
      id: selector.startsWith('id:') ? selector.slice(3) : selector,
      path: state.directory,
      hostId: 'local'
    })
  )
  const wait = vi.fn<N8nReviewTaskWorkspaceRuntime['waitForManagedWorktreeSetup']>(async () => {})
  const runtime = {
    createManagedWorktree: create,
    listDetectedManagedWorktrees: list,
    showManagedTerminalWorkspace: query,
    waitForManagedWorktreeSetup: wait
  }
  const resolveTarget = vi.fn(() => ({ ok: true as const, repo, cwd: state.directory }))
  return {
    ...f,
    create,
    list,
    query,
    wait,
    runtime,
    resolveTarget,
    child: () => child!,
    owner: createN8nAutomationWorkspaceOwner(runtime, resolveTarget)
  }
}

describe('automation workspace preparation through the original Orca runtime', () => {
  it.each(['folder:notes', 'r1::selected'])(
    'resolves the selected folder or worktree and uses its original setup owner: %s',
    async (workspaceId) => {
      const f = await workspaceFixture()
      const selected = await f.owner.workspace({ ...f.automation, workspaceId }, f.run)
      expect(selected).toEqual({ workspaceId, cwd: state.directory, executionHostId: 'local' })
      await f.owner.waitForSetup(selected)
      expect(f.wait).toHaveBeenCalledWith(
        workspaceId.startsWith('folder:') ? workspaceId : `id:${workspaceId}`
      )
      expect(f.create).not.toHaveBeenCalled()
    }
  )

  it('recovers the original per-run worktree after a lost response without starting a terminal Agent', async () => {
    const f = await workspaceFixture()
    const original = f.create.getMockImplementation()!
    f.create.mockImplementation(async (...args) => {
      await original(...args)
      throw new Error('response lost')
    })
    const automation = { ...f.automation, workspaceMode: 'new_per_run' as const }
    const first = await f.owner.workspace(automation, f.run)
    const replacement = createN8nAutomationWorkspaceOwner(f.runtime, f.resolveTarget)
    expect(await replacement.workspace(automation, f.run)).toEqual(first)
    expect(f.create).toHaveBeenCalledOnce()
    const args = f.create.mock.calls[0]![0]
    expect(args).toMatchObject({
      activate: false,
      branchNameConflictPolicy: 'error',
      observeSetupCompletion: true
    })
    expect(args).not.toHaveProperty('startupAgent')
    expect(args).not.toHaveProperty('startupPrompt')
    expect(args).not.toHaveProperty('createdWithAgent')
    expect(f.wait).not.toHaveBeenCalled()
  })

  it.each(['archived', 'renamed', 'duplicate'])(
    'refuses conflicting original per-run metadata: %s',
    async (kind) => {
      const f = await workspaceFixture()
      const automation = { ...f.automation, workspaceMode: 'new_per_run' as const }
      await f.owner.workspace(automation, f.run)
      const child = f.child()
      const conflicting =
        kind === 'archived'
          ? { ...child, isArchived: true }
          : kind === 'renamed'
            ? { ...child, branch: 'another-branch' }
            : child
      f.list.mockResolvedValue({
        worktrees: kind === 'duplicate' ? [child, { ...child, id: 'other' }] : [conflicting],
        repoId: 'r1',
        authoritative: true
      })
      await expect(f.owner.workspace(automation, f.run)).rejects.toThrow(
        'n8n_automation_worktree_conflict'
      )
      expect(f.create).toHaveBeenCalledOnce()
    }
  )

  it('refuses SSH before interpreting its workspace path in a local provider', async () => {
    const f = await workspaceFixture()
    await expect(
      f.owner.workspace({ ...f.automation, executionTargetType: 'ssh' }, f.run)
    ).rejects.toThrow('n8n_automation_workspace_remote_unsupported')
    expect(f.query).not.toHaveBeenCalled()
    expect(f.create).not.toHaveBeenCalled()
  })
})
