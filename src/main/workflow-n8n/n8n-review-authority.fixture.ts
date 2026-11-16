import type { ManagedAgentWorkspaceSource } from '../native-session/managed-agent-workspace-host'
import { vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { dispatcherFixture } from '../workflow/workflow-review-intent-dispatcher.fixture'
import { WorkflowReviewIntentDispatcher } from '../workflow/workflow-review-intent-dispatcher'
import { N8nEngineClient } from './n8n-engine-client'
import { N8nWorkflowReviewAuthority } from './n8n-workflow-review-authority'
import type { N8nReviewQueueReader } from './n8n-review-execution-reader'
import type { N8nReviewRuntime } from './n8n-review-runtime'
import type {
  ResolveN8nReviewWorkspace,
  WaitN8nReviewWorkspaceSetup
} from './n8n-review-execution-workspace'

const versionId = '11111111-1111-4111-8111-111111111111'
const bridgeId = '00000000-0000-4000-8000-000000000001'
export function reviewAuthorityFixture(
  attach = true,
  feedback: {
    onEvidence?: () => void
    hasPendingFeedback?: () => boolean
    resolveExecutionWorkspace?: ResolveN8nReviewWorkspace
    waitForExecutionWorkspaceSetup?: WaitN8nReviewWorkspaceSetup
  } = {},
  workspaceSource?: Partial<ManagedAgentWorkspaceSource>
) {
  const f = dispatcherFixture()
  class AgentRegistry {
    getManagedAgentInstances() {
      return f.agents
    }
    getRepos() {
      return workspaceSource?.getRepos?.() ?? []
    }
    getFolderWorkspaces() {
      return workspaceSource?.getFolderWorkspaces?.() ?? []
    }
    getProjectGroups() {
      return workspaceSource?.getProjectGroups?.() ?? []
    }
    getWorktreeMeta(id: string) {
      return workspaceSource?.getWorktreeMeta?.(id)
    }
  }
  const agentSource = new AgentRegistry()
  let nodes: unknown[] = []
  let connections: unknown = {}
  let originalBody: unknown = null
  const state = {
    executionId: 'original-execution',
    failAcknowledgement: false,
    status: 'running',
    engineId: 'engine',
    versionId,
    corruptOrigin: false,
    outputAvailable: true
  }
  const snapshot = () => ({
    id: state.executionId,
    workflowId: 'original-flow',
    workflowVersionId: state.versionId,
    status: state.status,
    mode: 'webhook',
    startedAt: f.now,
    stoppedAt: state.status === 'running' ? null : f.now,
    workflowData: { nodes },
    data: {
      resultData: {
        runData: {
          'Executor: Start': [
            { data: { main: [[{ json: { body: state.corruptOrigin ? {} : originalBody } }]] } }
          ]
        }
      }
    }
  })
  const request = vi.fn<typeof fetch>(async (url, options) => {
    const path = new URL(String(url)).pathname
    const body = typeof options?.body === 'string' ? JSON.parse(options.body) : null
    if (path.startsWith('/webhook/')) {
      if (options?.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: { 'access-control-allow-methods': 'OPTIONS,POST' }
        })
      }
      originalBody = body
      if (state.failAcknowledgement) {
        throw new Error('fixture response lost')
      }
      return Response.json({
        executionId: state.executionId,
        workflowId: 'original-flow',
        intentId: body.studioReview.intentId
      })
    }
    if (path.startsWith('/api/v1/credentials/')) {
      return Response.json({}, { status: 404 })
    }
    if (path === '/api/v1/credentials') {
      return Response.json({ id: body.id, name: body.name, type: body.type })
    }
    if (path === '/api/v1/workflows' && options?.method === 'POST') {
      nodes = body.nodes
      connections = body.connections
      return Response.json({ id: 'original-flow', name: 'Review', versionId, active: false })
    }
    if (path.endsWith('/publish')) {
      return Response.json({
        id: 'original-flow',
        name: 'Review',
        active: true,
        activeVersionId: versionId
      })
    }
    if (path === `/api/v1/workflows/original-flow/${versionId}`) {
      return Response.json({ workflowId: 'original-flow', versionId, nodes, connections })
    }
    if (path === '/api/v1/workflows/original-flow') {
      return Response.json({
        id: 'original-flow',
        name: 'Review',
        active: true,
        versionId,
        activeVersionId: versionId,
        nodes,
        connections,
        settings: {}
      })
    }
    if (path === '/api/v1/executions') {
      return Response.json({ data: originalBody ? [snapshot()] : [], nextCursor: null })
    }
    if (path === `/api/v1/executions/${state.executionId}`) {
      return Response.json(snapshot())
    }
    throw new Error('fixture_unexpected_api')
  })
  const client = new N8nEngineClient('https://engine.example', 'fixture-private-key', request)
  const send = vi.fn(async () => ({ turnId: 'fixture-turn' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    createSession: async (binding) => ({
      runtimeSessionId: `isolated-${binding.managedAgentId}`,
      providerSessionId: `isolated-${binding.managedAgentId}`
    }),
    resume: async () => ({ runtimeSessionId: 'fixture', messages: [] }),
    send,
    sendWithReceipt: send,
    abort: async () => {},
    close: async () => {},
    onEvent: () => () => {}
  }
  const findManagedRequest = vi.fn<N8nReviewQueueReader['findManagedRequest']>(() => null)
  const findManagedRequestAttempt = vi.fn<N8nReviewQueueReader['findManagedRequestAttempt']>(
    (id, key, itemId) => {
      const original = findManagedRequest(id, key)
      return original && (!itemId || itemId === original.id) ? { original, item: original } : null
    }
  )
  const adapters = new Map([
    ['codex', adapter],
    ['grok', adapter]
  ])
  const authority = new N8nWorkflowReviewAuthority({
    ...feedback,
    kernel: f.kernel,
    agents: agentSource,
    adapters,
    queue: { findManagedRequest, findManagedRequestAttempt },
    now: () => new Date(f.now)
  })
  const runtime: N8nReviewRuntime = {
    ready: Promise.resolve(),
    startupError: null,
    host: {
      status: () => ({
        running: true,
        connectionId: bridgeId,
        bridgeUrl: 'http://127.0.0.1:4781',
        protectionGap: null,
        capabilities: {
          task: true,
          status: true,
          cancel: true,
          retry: true,
          output: state.outputAvailable
        }
      }),
      credentialForN8n: () => ({
        id: 'bridge-credential',
        name: 'Bridge',
        type: 'httpHeaderAuth' as const,
        data: { name: 'Authorization', value: 'Bearer fixture-bridge-token' }
      }),
      setReviewAdmissionVerifier: vi.fn(),
      setReviewEvidenceObserver: vi.fn(),
      readTask: async () => null,
      cancelTask: async () => {
        throw new Error('no fixture native task')
      }
    },
    connection: {
      status: () => ({
        settings: {
          baseUrl: 'https://engine.example',
          connectionId: bridgeId,
          allowInsecureLocalhost: false
        },
        hasCredential: true,
        protectionGap: null
      }),
      client: () => client,
      verifiedNativeEngineIdentities: async () => [state.engineId]
    }
  }
  if (attach) {
    authority.attachRuntime(runtime)
  }
  const dispatcher = new WorkflowReviewIntentDispatcher({
    kernel: f.kernel,
    agents: agentSource,
    authority,
    now: () => new Date(f.now)
  })
  dispatcher.prepare(f.intent)
  return {
    ...f,
    agentSource,
    authority,
    dispatcher,
    runtime,
    request,
    state,
    snapshot,
    findManagedRequest,
    findManagedRequestAttempt,
    adapters,
    adapter,
    close: () => {
      authority.close()
      f.closeKernel()
    }
  }
}
