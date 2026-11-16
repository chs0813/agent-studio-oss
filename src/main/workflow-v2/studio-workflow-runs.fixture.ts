import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { Repo } from '../../shared/repo-types'
import type { Project } from '../../shared/project-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { ticketApprovalsFixture } from '../studio-tickets/studio-ticket-approvals.fixture'
import { organizationOf } from '../studio-tickets/studio-ticket.fixture'
import { WorkflowV2DefinitionService } from './workflow-v2-definition-service'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { nativeWorkflowOutputPersistence } from '../workflow/native-workflow-output-persistence'
import { NativeWorkflowExecutionAuthority } from './native-workflow-execution-authority'
import { StudioWorkflowRuns } from './studio-workflow-runs'
import type { StudioWorkflowDependencies } from './studio-workflow-dependencies'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'

export function workflowRunsFixture() {
  const f = ticketApprovalsFixture('operator')
  f.directory.organizationUnits = f.directory.organizationUnits?.map((unit) =>
    unit.id === 'dev' ? { ...unit, projectId: undefined } : unit
  )
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'studio-workflow-owner-')))
  const db = new OrchestrationDb(':memory:')
  const instances: ManagedAgentInstance[] = ['lead', 'eng'].map((id) => ({
    id,
    system: 'codex',
    displayName: id,
    workspaceId: 'global-floating-terminal',
    workspacePath: cwd,
    createdAt: '2026-11-01T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: `private-${id}` },
    providerSessionLifecycle: 'durable'
  }))
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const messages = new Map<string, NativeChatMessage[]>()
  let creations = 0
  let turns = 0
  const createSession = vi.fn(async () => ({ runtimeSessionId: `child-${++creations}` }))
  const sendWithReceipt = vi.fn(async (binding: NativeSessionBinding, _text: string) => {
    const turnId = `turn-${++turns}`
    const message: NativeChatMessage = {
      id: `message-${turnId}`,
      role: 'assistant',
      blocks: [{ type: 'text', text: 'RESULT' }],
      timestamp: Date.now(),
      source: 'transcript',
      turnId
    }
    messages.set(binding.sessionId, [...(messages.get(binding.sessionId) ?? []), message])
    for (const listener of listeners) {
      listener({ binding, message })
    }
    return { turnId }
  })
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    exactSessionTurn: true,
    createSession,
    sendWithReceipt,
    ensureCreatedSession: async () => {},
    getSessionControls: async (binding): Promise<NativeSessionControlsSnapshot> => ({
      options: [
        {
          id: 'model',
          label: 'Model',
          category: 'model',
          valueSource: 'reported',
          transport: 'agent-session',
          settable: true,
          kind: {
            type: 'select',
            currentValue: binding.sessionId.startsWith('private-')
              ? 'seed-model'
              : 'native-current',
            choices: ['seed-model', 'native-current'].map((value) => ({ value, label: value }))
          }
        }
      ],
      commands: [],
      approvals: []
    }),
    resume: async (binding) => ({
      runtimeSessionId: binding.sessionId,
      messages: messages.get(binding.sessionId) ?? []
    }),
    send: async () => {
      throw new Error('receipt_required')
    },
    abort: async () => {},
    close: async () => {},
    onEvent: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  const adapters = new Map([['codex', adapter]])
  const repos: Repo[] = []
  const projects: Project[] = []
  const agents = {
    getManagedAgentInstances: () => instances,
    getRepos: () => repos,
    getProjects: () => projects
  }
  const workflowDataPlane = new WorkflowDataPlane({
    repository: f.kernel,
    agents,
    readProviderMessages: async (binding) => messages.get(binding.sessionId) ?? []
  })
  let runs: StudioWorkflowRuns | null = null
  const nativeDependencies: NativeWorkflowExecutionAuthorityDeps = {
    orchestrationDb: db,
    agents,
    nativeSessionAdapters: adapters,
    workflowDataPlane,
    ...nativeWorkflowOutputPersistence({ repository: f.kernel, dataPlane: workflowDataPlane }),
    onRunSettled: (id) => runs?.observe(id)
  }
  const native = new NativeWorkflowExecutionAuthority(nativeDependencies)
  const dependencies: StudioWorkflowDependencies = {
    kernel: f.kernel,
    tickets: f.tickets,
    organization: () => organizationOf(f.directory),
    agents,
    adapters,
    native,
    rooms: f.repository,
    approvals: f.approvals,
    workflowDataPlane
  }
  runs = new StudioWorkflowRuns(dependencies)
  const definitions = new WorkflowV2DefinitionService({ repository: f.kernel })
  definitions.saveDraft({
    workflowId: 'method',
    expectedVersion: null,
    title: 'Original workflow',
    inputSchema: {},
    outputSchema: {},
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      task('first'),
      {
        id: 'review',
        type: 'approval',
        typeVersion: 1,
        title: 'Review',
        config: { prompt: 'Review original result' }
      },
      task('last'),
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      edge('start', 'first', 'output'),
      edge('first', 'review', 'result'),
      edge('review', 'last', 'approved'),
      edge('last', 'end', 'result')
    ]
  })
  definitions.publish({ workflowId: 'method', expectedVersion: 1 })
  return {
    ...f,
    db,
    runs,
    native,
    dependencies,
    nativeDependencies,
    agents,
    repos,
    projects,
    cwd,
    instances,
    createSession,
    sendWithReceipt,
    close: () => {
      runs?.close()
      db.close()
      f.close()
      rmSync(cwd, { recursive: true, force: true })
    }
  }
}
function task(id: string) {
  return {
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'role', roleId: 'dev-eng' },
      promptTemplate: `Run ${id}`,
      bindings: {},
      output: { mode: 'reply_ref' },
      retryPolicy: { maxAttempts: 1, backoff: 'none' }
    }
  }
}
function edge(source: string, target: string, port: string) {
  return {
    id: `${source}-${target}`,
    source: { nodeId: source, port },
    target: { nodeId: target, port: 'input' }
  }
}
