import type { N8nPublicationReader } from '../../shared/n8n-publication-status'
import { expect, vi } from 'vitest'
import type { AutomationCreateInput } from '../../shared/automations-types'
import type { AutomationWorkflowRef } from '../../shared/automation-workflow-ref'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { makeAutomationServiceTestRepo } from './automation-service-test-repo'
import { createAutomationRunWriter } from './automation-run-writer'
import { N8nWorkflowAutomationRuntime } from './n8n-workflow-automation-runtime'
import { N8nEngineClient } from '../workflow-n8n/n8n-engine-client'
import { buildN8nNativeAgentWorkflow } from '../workflow-n8n/n8n-native-task-workflow'
import { addN8nAutomationTrigger } from '../workflow-n8n/n8n-automation-trigger'
import { loadRetainedWorkflowAutomationFixture } from './retained-workflow-automation.fixture'
import { z } from 'zod'

const connectionId = '244db67e-8911-4a5d-bae8-0b9c38e03dc0'
export const n8nAutomationFixtureVersion = '6f4e72eb-431d-465b-8cb0-6e4f077d06f0'
export const n8nAutomationFixtureRef = {
  workflowId: 'flow',
  version: n8nAutomationFixtureVersion,
  executionAuthority: 'n8n' as const,
  engineConnectionId: 'n8n-tag:original',
  webhookPath: 'studio-automation-existing'
}
const version = n8nAutomationFixtureVersion
const ref = n8nAutomationFixtureRef

export async function createN8nAutomationRuntimeFixture(
  options: {
    directory?: string
    retainedWorkflowRef?: AutomationWorkflowRef
    agentId?: AutomationCreateInput['agentId']
  } = {}
) {
  const { Store, initDataPath } = await import('../persistence')
  initDataPath()
  let store = new Store()
  store.addRepo(makeAutomationServiceTestRepo())
  const definition: AutomationCreateInput = {
    name: 'Original n8n',
    prompt: 'Do not execute this fallback',
    workflowRef: ref,
    agentId: options.agentId ?? 'codex',
    projectId: 'r1',
    workspaceMode: 'existing',
    workspaceId: 'wt1',
    timezone: 'UTC',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: Date.now()
  }
  let retainedId: string | undefined
  if (options.retainedWorkflowRef) {
    if (!options.directory) {
      throw new Error('Retained fixture directory required')
    }
    const loaded = await loadRetainedWorkflowAutomationFixture({
      directory: options.directory,
      store,
      automation: { ...definition, workflowRef: options.retainedWorkflowRef },
      reload: async () => new Store()
    })
    store = loaded.store
    retainedId = loaded.automation.id
  }
  const automation = retainedId
    ? store.listAutomations().find((entry) => entry.id === retainedId)
    : store.createAutomation(definition)
  if (!automation) {
    throw new Error('Automation fixture missing')
  }
  const runs = createAutomationRunWriter(store, null)
  const run = runs.createRun(automation, Date.now(), 'manual')
  const credential = {
    id: 'bridge',
    name: 'Studio bridge',
    type: 'httpHeaderAuth' as const,
    data: { name: 'Authorization', value: 'Bearer sealed-test-token' }
  }
  const draft = buildN8nNativeAgentWorkflow({
    url: 'http://127.0.0.1:9009',
    managedAgentId: 'existing',
    auth: { kind: 'credential', id: credential.id, name: credential.name },
    workflowId: 'flow',
    title: 'Original n8n',
    prompt: 'Real task',
    sourceNodeId: 'agent',
    engineConnectionId: ref.engineConnectionId
  })
  addN8nAutomationTrigger(
    draft,
    { kind: 'credential', id: credential.id, name: credential.name },
    ref.webhookPath
  )
  const execution = {
    id: '17',
    workflowId: 'flow',
    workflowVersionId: version,
    status: 'success',
    mode: 'webhook',
    startedAt: new Date().toISOString(),
    stoppedAt: new Date().toISOString(),
    workflowData: { nodes: draft.nodes },
    data: {
      resultData: {
        runData: {
          Start: [
            {
              data: {
                main: [
                  [
                    {
                      json: {
                        body: {
                          studioAutomation: {
                            intentId: run.id,
                            workflowId: 'flow',
                            versionId: version
                          }
                        }
                      }
                    }
                  ]
                ]
              }
            }
          ],
          'Native task identity': [
            {
              data: {
                main: [
                  [
                    {
                      json: {
                        executionId: '17',
                        engineConnectionId: ref.engineConnectionId,
                        nodeId: 'agent',
                        requestId: 'first',
                        managedAgentId: 'existing'
                      }
                    }
                  ]
                ]
              }
            }
          ]
        }
      }
    }
  }
  const native: NativeChatQueueItem = {
    id: 'native-1',
    hostKey: 'local',
    binding: {
      agent: 'codex',
      sessionId: 'original-session',
      cwd: '/workspace',
      managedAgentId: 'existing'
    },
    status: 'working',
    text: 'Real task',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    idempotencyKey: 'original-request'
  }
  let loseResponse = false
  let currentVersion = version
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url.includes('/webhook/')) {
      const body = z
        .object({ studioAutomation: z.object({ intentId: z.string() }) })
        .parse(JSON.parse(String(init?.body)))
      const intentId = body.studioAutomation.intentId
      execution.data.resultData.runData.Start[0].data.main[0][0].json.body.studioAutomation.intentId =
        intentId
      expect(store.listAutomationRuns().find((row) => row.id === intentId)?.status).toBe(
        'dispatching'
      )
      if (loseResponse) {
        throw new Error('Connection dropped after acceptance')
      }
      return Response.json({ executionId: '17', workflowId: 'flow', intentId })
    }
    if (url.includes('/executions/17')) {
      return Response.json(execution)
    }
    if (url.includes('/executions?')) {
      return Response.json({ data: [execution], nextCursor: null })
    }
    if (
      url.endsWith(`/workflows/flow/${version}`) ||
      url.endsWith(`/workflows/flow/${currentVersion}`)
    ) {
      return Response.json({
        workflowId: 'flow',
        versionId: url.endsWith(`/${version}`) ? version : currentVersion,
        nodes: draft.nodes,
        connections: draft.connections
      })
    }
    if (url.endsWith('/workflows/flow')) {
      return Response.json({
        id: 'flow',
        name: draft.name,
        active: true,
        versionId: currentVersion,
        activeVersionId: currentVersion,
        nodes: draft.nodes,
        connections: draft.connections,
        settings: draft.settings
      })
    }
    throw new Error(`Unexpected route ${url}`)
  })
  const client = new N8nEngineClient('http://127.0.0.1:9080', 'public-test-key', transport)
  const host = {
    credentialForN8n: vi.fn(() => credential),
    credentialIdentity: () => credential.id,
    ensureCallbackReady: vi.fn(async () => {}),
    readTask: async () => native,
    cancelTask: async () => native
  }
  const readPublicationStatus = vi.fn<N8nPublicationReader>(async () => ({
    status: 'published',
    liveVersionId: currentVersion,
    pendingVersionId: null
  }))
  const runtime = new N8nWorkflowAutomationRuntime({
    readPublicationStatus,
    host,
    connection: {
      client: () => client,
      status: () => ({
        settings: { connectionId, baseUrl: 'http://127.0.0.1:9080' },
        hasCredential: true,
        protectionGap: null
      }),
      verifiedNativeEngineIdentities: async () => [ref.engineConnectionId]
    }
  })
  return {
    get store() {
      return store
    },
    reload: () => {
      store.flushOrThrow()
      store = new Store()
      return store
    },
    connectionId,
    automation,
    run,
    runs,
    runtime,
    host,
    readPublicationStatus,
    native,
    execution,
    transport,
    setLoseResponse: () => {
      loseResponse = true
    },
    changeVersion: () => {
      currentVersion = '00000000-0000-4000-8000-000000000001'
    }
  }
}
