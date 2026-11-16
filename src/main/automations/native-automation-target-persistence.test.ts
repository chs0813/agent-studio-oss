import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeAutomationServiceTestRepo } from './automation-service-test-repo'
import { n8nAutomationFixtureRef } from './n8n-automation-runtime.fixture'
import { AutomationService } from './service'
import { NativeAutomationRuntime } from './native-automation-runtime'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { AutomationCreateInput } from '../../shared/automations-types'

vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getName: () => 'studio-test',
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    on: () => {},
    whenReady: () => Promise.resolve()
  },
  safeStorage: { isEncryptionAvailable: () => false },
  ipcMain: { on: () => {}, handle: () => {} },
  BrowserWindow: { getAllWindows: () => [] }
}))

const { Store } = await import('../persistence/loading-store/store')
const stores: InstanceType<typeof Store>[] = []
const directories: string[] = []
afterEach(async () => {
  for (const store of stores.splice(0)) {
    await store.flushPendingOrThrowAsync()
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'studio-native-automation-target-'))
  directories.push(directory)
  const dataFile = join(directory, 'state.json')
  const open = () => {
    const store = new Store({ dataFile })
    stores.push(store)
    return store
  }
  const store = open()
  store.addRepo(makeAutomationServiceTestRepo())
  const input: AutomationCreateInput = {
    name: 'Existing directory Agent',
    prompt: 'Original request',
    managedAgentId: 'directory-agent-one',
    precheck: { command: 'original-precheck', timeoutSeconds: 30 },
    projectId: 'r1',
    workspaceMode: 'existing',
    workspaceId: 'wt1',
    reuseSession: true,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: 1_792_000_000_000
  }
  return { store, input, open }
}

describe('native automation stable target persistence', () => {
  it('persists a directory target without inventing a provider', async () => {
    const f = fixture()
    const automation = f.store.createAutomation(f.input)
    await f.store.flushPendingOrThrowAsync()
    expect(
      f
        .open()
        .listAutomations()
        .find((item) => item.id === automation.id)
    ).toMatchObject({
      managedAgentId: 'directory-agent-one'
    })
    expect(automation.agentId).toBeUndefined()
  })

  it('switches a retained provider record only after an explicit directory target patch', () => {
    const f = fixture()
    const legacy = f.store.createAutomation({
      ...f.input,
      managedAgentId: undefined,
      agentId: 'codex'
    })
    expect(legacy.agentId).toBe('codex')
    const migrated = f.store.updateAutomation(legacy.id, { managedAgentId: 'directory-agent-one' })
    expect(migrated.managedAgentId).toBe('directory-agent-one')
    expect(migrated.agentId).toBeUndefined()
  })

  it('freezes the original request, target, precheck and workspace before later definition edits', async () => {
    const f = fixture()
    const automation = f.store.createAutomation(f.input)
    const run = f.store.createAutomationRun(automation, 1_792_000_000_001, 'manual')
    f.store.updateAutomation(automation.id, {
      managedAgentId: 'directory-agent-two',
      prompt: 'Changed request',
      precheck: { command: 'changed-precheck', timeoutSeconds: 10 },
      workspaceId: 'wt2',
      reuseSession: false
    })
    await f.store.flushPendingOrThrowAsync()
    expect(
      f
        .open()
        .listAutomationRuns(automation.id)
        .find((item) => item.id === run.id)
    ).toMatchObject({
      sessionKind: 'native',
      nativeTarget: {
        managedAgentId: 'directory-agent-one',
        prompt: 'Original request',
        precheck: { command: 'original-precheck', timeoutSeconds: 30 },
        reuseSession: true
      },
      nativeQueueItemId: null,
      nativePreparation: {
        selection: { workspaceMode: 'existing', workspaceId: 'wt1' },
        tasks: []
      }
    })
  })

  it('does not persist an unused provider placeholder for new workflow records', () => {
    const f = fixture()
    const workflow = f.store.createAutomation({
      ...f.input,
      managedAgentId: undefined,
      agentId: 'codex',
      workflowRef: n8nAutomationFixtureRef
    })
    expect(workflow.agentId).toBeUndefined()
    expect(workflow.managedAgentId).toBeUndefined()
  })

  it('clears a direct target when the definition switches to a published workflow', () => {
    const f = fixture()
    const automation = f.store.createAutomation(f.input)
    const workflow = f.store.updateAutomation(automation.id, {
      workflowRef: n8nAutomationFixtureRef,
      managedAgentId: null
    })
    expect(workflow.managedAgentId).toBeUndefined()
    expect(workflow.agentId).toBeUndefined()
  })

  it('refuses to clear a direct target without selecting a workflow', () => {
    const f = fixture()
    const automation = f.store.createAutomation(f.input)
    expect(() => f.store.updateAutomation(automation.id, { managedAgentId: null })).toThrow(
      'Select an Agent from the directory.'
    )
    expect(f.store.listAutomations()[0]?.managedAgentId).toBe('directory-agent-one')
  })
  it('dispatches a directory task without a renderer or headless terminal owner', async () => {
    const f = fixture()
    const automation = f.store.createAutomation(f.input)
    let item: NativeChatQueueItem | null = null
    const rendererSend = vi.fn()
    const binding = {
      agent: 'hermes' as const,
      managedAgentId: f.input.managedAgentId,
      cwd: '/selected-workspace',
      sessionId: 'original-child'
    }
    const dispatcher = new NativeAutomationRuntime({
      read: (id) => f.store.listAutomationRuns().find((run) => run.id === id),
      save: async (result) => {
        const run = f.store.updateAutomationRun(result)
        await f.store.flushPendingOrThrowAsync()
        return run
      },
      findAccepted: async () => item,
      prepare: async () => binding,
      precheck: async () => null,
      send: async (target, text, key) => {
        item = {
          id: 'queue-receipt',
          hostKey: 'local',
          binding: target,
          text,
          idempotencyKey: key,
          status: 'working',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
        return { ok: true, queueItemId: item.id, queueStatus: item.status }
      }
    })
    const service = new AutomationService(f.store, { nativeDispatcher: dispatcher })
    service.setWebContents({ isDestroyed: () => false, send: rendererSend })
    const run = await service.runNow(automation.id)
    expect(run).toMatchObject({
      status: 'dispatched',
      sessionKind: 'native',
      nativeQueueItemId: 'queue-receipt'
    })
    expect(rendererSend).not.toHaveBeenCalled()
  })
})
