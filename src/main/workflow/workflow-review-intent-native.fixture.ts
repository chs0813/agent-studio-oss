import { expect, vi } from 'vitest'
import { realpathSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  WORKFLOW_ARTIFACT_PATH_FIELD,
  WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG
} from '../../shared/agent-studio/workflow-artifact-contract'
import { ArtifactRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { LegacyNativeWorkflowFixture } from '../workflow-v2/legacy-native-workflow.fixture'
import { nativeWorkflowOutputPersistence } from '../workflow/native-workflow-output-persistence'
import { WorkflowDataPlane } from './workflow-data-plane'
import { WorkflowReviewIntentDispatcher } from './workflow-review-intent-dispatcher'
import { dispatcherFixture } from './workflow-review-intent-dispatcher.fixture'

export function simulatedProvider(
  now: string,
  onSend?: (binding: NativeSessionBinding) => void,
  artifactPath?: string
) {
  const draft = {
    title: 'Competitor report',
    requirement: 'browser isolation',
    ...(artifactPath ? { artifactPath } : {})
  }
  const review: {
    decision: string
    receivedDraft: unknown
    reasons?: string | string[]
  } = {
    decision: 'accept',
    receivedDraft: draft
  }
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const sends: { binding: NativeSessionBinding; prompt: string; turnId: string }[] = []
  const send = async (
    binding: NativeSessionBinding,
    prompt: string,
    options?: NativeSessionSendOptions
  ) => {
    options?.beforeMutation?.()
    options?.beforeSend()
    const turnId = `simulated-turn-${sends.length + 1}`
    sends.push({ binding, prompt, turnId })
    // A real reviewer must supply reasons when it asks for rework: without them main cannot
    // build a bound round input for the next executor round, so a reasons-less rework is refused.
    const reviewerValue =
      review.decision === 'rework' && review.reasons === undefined
        ? { ...review, reasons: 'The draft is missing a required section.' }
        : review
    const text = JSON.stringify(binding.managedAgentId === 'executor' ? draft : reviewerValue)
    for (const listener of listeners) {
      listener({
        binding,
        message: {
          id: `simulated-message-${sends.length}`,
          role: 'assistant',
          blocks: [{ type: 'text', text }],
          timestamp: Date.parse(now),
          source: 'transcript',
          turnId
        }
      })
    }
    onSend?.(binding)
    return { turnId }
  }
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    exactSessionTurn: true,
    resume: async (binding) => ({ runtimeSessionId: binding.sessionId, messages: [] }),
    send,
    sendWithReceipt: send,
    abort: async () => {},
    close: async () => {},
    onEvent(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  return { adapter, sends, draft, review }
}

export function nativeFixture(
  onSend?: (binding: NativeSessionBinding, fixture: ReturnType<typeof dispatcherFixture>) => void,
  dbPath = ':memory:',
  kernelPath = ':memory:',
  artifactPath?: string
) {
  const f = dispatcherFixture(
    artifactPath
      ? (graph) => {
          const executor = graph.nodes.find((node) => node.id === 'executor')
          if (!executor) {
            throw new Error('Fixture executor missing')
          }
          executor.config.output = {
            mode: 'structured',
            schema: {
              type: 'object',
              required: ['title', 'requirement', WORKFLOW_ARTIFACT_PATH_FIELD],
              properties: {
                title: { type: 'string' },
                requirement: { type: 'string' },
                [WORKFLOW_ARTIFACT_PATH_FIELD]: { type: 'string' }
              },
              [WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG]: WORKFLOW_ARTIFACT_PATH_FIELD
            }
          }
        }
      : undefined,
    kernelPath
  )
  const db = new OrchestrationDb(dbPath)
  const dataPlane = new WorkflowDataPlane({
    repository: f.kernel,
    agents: { getManagedAgentInstances: () => f.agents },
    now: () => f.now
  })
  const provider = simulatedProvider(f.now, (binding) => onSend?.(binding, f), artifactPath)
  const authority = new LegacyNativeWorkflowFixture({
    orchestrationDb: db,
    agents: { getManagedAgentInstances: () => f.agents },
    nativeSessionAdapters: new Map([
      ['codex', provider.adapter],
      ['grok', provider.adapter]
    ]),
    workflowDataPlane: dataPlane,
    ...nativeWorkflowOutputPersistence({ repository: f.kernel, dataPlane }),
    now: () => new Date(f.now)
  })
  const dispatcher = new WorkflowReviewIntentDispatcher({
    kernel: f.kernel,
    authority,
    agents: { getManagedAgentInstances: () => f.agents },
    now: () => new Date(f.now)
  })
  return { f, db, provider, authority, dispatcher }
}

export async function completedFileRound(
  f = nativeFixture(),
  prepared?: {
    intent: Parameters<typeof f.dispatcher.prepare>[0]
    call: Parameters<typeof f.dispatcher.dispatch>[0]
  }
) {
  const { intent, call } = prepared ?? { intent: f.f.intent, call: f.f.call }
  f.dispatcher.prepare(intent)
  const { workflowRunId } = await f.dispatcher.dispatch(call)
  await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
  const run = f.authority.get(workflowRunId)!
  const agent = f.f.agents.find((item) => item.id === 'executor')!
  const root = realpathSync(agent.workspacePath!)
  const body = '{}'
  writeFileSync(join(root, 'draft.json'), body)
  const file = ArtifactRefSchema.parse({
    schemaVersion: 1,
    refId: 'binding-file',
    scope: { kind: 'workflow', id: workflowRunId },
    kind: 'studio_file',
    uri: pathToFileURL(join(root, 'draft.json')).href,
    mediaType: 'application/json',
    sha256: `sha256:${createHash('sha256').update(body).digest('hex')}`
  })
  // Only the file projection is injected; native dispatch/completion and frozen identity remain real.
  vi.spyOn(f.authority, 'get').mockImplementation((id) =>
    id === workflowRunId
      ? {
          ...run,
          nodes: run.nodes.map((node) =>
            node.nodeId === 'executor' ? { ...node, artifactRefs: [file] } : node
          )
        }
      : null
  )
  return { f, agent, root }
}
