import { afterEach, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { NativeWorkflowSessionStore } from './native-workflow-session-store'
import type { NativeWorkflowSessionScope } from './native-workflow-session-store'
import type {
  NativeSessionBinding,
  NativeSessionAdapter
} from '../../shared/native-session-adapter-types'
import type { NativeSessionPreparation } from '../../shared/native-session-preparation'
import { prepareIsolatedNativeSession } from '../native-session/native-isolated-session-preparation'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'

const owners: OrchestrationDb[] = []
afterEach(() => {
  for (const owner of owners.splice(0)) {
    owner.close()
  }
})
function fixture(nodeId = 'work') {
  const owner = new OrchestrationDb(':memory:')
  owners.push(owner)
  const store = new NativeWorkflowSessionStore(owner)
  const scope: NativeWorkflowSessionScope = {
    workflowRunId: 'workflow-run',
    nodeId,
    planHash: `sha256:${'a'.repeat(64)}`,
    agentId: 'staff',
    provider: 'codex',
    workspaceId: 'workspace',
    executionHostId: 'local',
    approvedRoot: '/tmp'
  }
  const binding: NativeSessionBinding = {
    agent: 'codex',
    sessionId: 'source-private',
    managedAgentId: 'staff',
    cwd: '/tmp'
  }
  const creation: NativeSessionPreparation = {
    creationId: 'creation',
    state: 'pending',
    sourceBinding: binding,
    executionWorkspace: {
      workspaceId: scope.workspaceId,
      cwd: scope.approvedRoot,
      executionHostId: scope.executionHostId
    }
  }
  return { owner, store, scope, binding, creation }
}

it('does not create a journal table during read-only observation', () => {
  const f = fixture()
  expect(f.store.get('missing', 'work')).toBeNull()
  expect(f.store.list('missing')).toEqual([])
  expect(
    f.owner.db
      .prepare("SELECT name FROM sqlite_master WHERE name = 'studio_workflow_node_sessions'")
      .get()
  ).toBeUndefined()
})

it('journals creation intent with CAS and refuses a second creation claimant', () => {
  const f = fixture()
  const pending = f.store.claim(f.scope, f.creation, f.binding)
  const creating = f.store.save(pending, { ...f.creation, state: 'creating' }, f.binding)
  expect(creating.revision).toBe(1)
  expect(() => f.store.save(pending, { ...f.creation, state: 'creating' }, f.binding)).toThrow(
    'workflow_native_session_creation_conflict'
  )
  expect(() => f.store.save(creating, f.creation, f.binding)).toThrow(
    'workflow_native_session_transition_invalid'
  )
})

it('retains a lost creation as unconfirmed without another native creation RPC', async () => {
  const f = fixture()
  const pending = f.store.claim(f.scope, f.creation, f.binding)
  f.store.save(pending, { ...f.creation, state: 'creating' }, f.binding)
  const recorded = f.store.get(f.scope.workflowRunId, f.scope.nodeId)
  if (!recorded) {
    throw new Error('missing creation journal')
  }
  const create = vi.fn(async () => ({ runtimeSessionId: 'new-session' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    createSession: create,
    resume: async () => ({ runtimeSessionId: 'new-session', messages: [] }),
    send: async () => {},
    abort: async () => {},
    onEvent: () => () => {},
    close: async () => {}
  }
  await expect(
    prepareIsolatedNativeSession({
      adapter,
      binding: recorded.binding,
      creation: recorded.creation,
      save: () => {},
      errorPrefix: 'workflow_native_session'
    })
  ).rejects.toThrow('workflow_native_session_creation_unconfirmed')
  expect(create).not.toHaveBeenCalled()
})

it('never treats a private source SID or another node’s SID as an isolated binding', () => {
  const f = fixture()
  const pending = f.store.claim(f.scope, f.creation, f.binding)
  const creating = f.store.save(pending, { ...f.creation, state: 'creating' }, f.binding)
  expect(() => f.store.save(creating, { ...f.creation, state: 'bound' }, f.binding)).toThrow(
    'workflow_native_session_binding_invalid'
  )
  const isolated = {
    ...f.binding,
    sessionId: 'isolated-session',
    sourceSessionId: f.binding.sessionId
  }
  const bound = f.store.save(creating, { ...f.creation, state: 'bound' }, isolated)
  const ready = f.store.save(bound, { ...f.creation, state: 'ready' }, isolated)
  expect(ready.binding.sessionId).toBe('isolated-session')
  const nextScope = { ...f.scope, nodeId: 'other-node' }
  const next = f.store.claim(nextScope, { ...f.creation, creationId: 'other-creation' }, f.binding)
  const nextCreating = f.store.save(next, { ...next.creation, state: 'creating' }, next.binding)
  expect(f.store.reserved(isolated, nextScope.workflowRunId, nextScope.nodeId)).toBe(true)
  expect(() => f.store.save(nextCreating, { ...next.creation, state: 'bound' }, isolated)).toThrow()
  expect(f.store.get(nextScope.workflowRunId, nextScope.nodeId)?.creation.state).toBe('creating')
})

it('rejects cross-host scope changes instead of repurposing an existing preparation', () => {
  const f = fixture()
  f.store.claim(f.scope, f.creation, f.binding)
  const changed = { ...f.scope, executionHostId: 'ssh:other' }
  expect(() =>
    f.store.claim(
      changed,
      {
        ...f.creation,
        executionWorkspace: {
          workspaceId: changed.workspaceId,
          cwd: changed.approvedRoot,
          executionHostId: changed.executionHostId
        }
      },
      f.binding
    )
  ).toThrow('workflow_native_session_scope_changed')
})
