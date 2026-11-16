import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import type { WorkflowDefinitionV2 } from '../../src/shared/agent-studio/workflow-v2-types'
import {
  WORKFLOW_ARTIFACT_PATH_FIELD,
  WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG
} from '../../src/shared/agent-studio/workflow-artifact-contract'
import { reviewCanaryBrief } from './native-workflow-review-canary-brief'
import {
  reviewCanaryReportPrompt,
  reviewCanaryAcknowledgementPrompt,
  REVIEW_CANARY_ACKNOWLEDGEMENT_SCHEMA
} from './native-workflow-review-canary-report'

/** Files the canary pins so the receipt can prove byte identity of the reviewed draft. */
export const REVIEW_CANARY_DRAFT_FILE = 'review-draft.json'

export type ReviewCanaryReadiness = Readonly<{
  ready: boolean
  executionMode: 'live-explicit'
  providerRequests: 0
  blockers: string[]
  verifiedSurface: string[]
}>

/** Structural preconditions of the real three-role chain; provider session checks happen at run. */
export function reviewCanaryReadiness(): ReviewCanaryReadiness {
  const blockers: string[] = []
  return {
    ready: blockers.length === 0,
    executionMode: 'live-explicit',
    providerRequests: 0,
    blockers,
    verifiedSurface: [
      'executor produces a structured draft on its own provider session',
      'executor names that file through the artifact handoff contract, so main records a durable workflow artifact reference whose bytes it hashed',
      'reviewer consumes that exact draft and returns a decision + receivedDraft verdict',
      'main promotes only completed native evidence into the review contract'
    ]
  }
}

/**
 * The only graph shape the production admission gate accepts: exactly two agent tasks, the
 * reviewer bound to the executor result and required to answer with decision + receivedDraft.
 * Executor and reviewer targets come from host-verified managed agents, never from the model.
 */
export function reviewCanaryDefinition(input: {
  workflowId: string
  executorAgentId: string
  reviewerAgentId: string
  now?: string
  /** Real business task instead of the synthetic canary prompt; the graph shape never changes. */
  businessTask?: boolean
  /** Requirement the test control injected after the previous draft, if any. */
  injectedRequirement?: string
}): WorkflowDefinitionV2 {
  const now = input.now ?? new Date().toISOString()
  const brief = input.businessTask ? reviewCanaryBrief(input.injectedRequirement) : null
  return {
    schemaVersion: 2,
    workflowId: input.workflowId,
    version: 1,
    // saveDraft requires the draft lifecycle; publish() is what makes it runnable.
    lifecycle: 'draft',
    title: 'Three-role review canary',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: now,
    updatedAt: now,
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'executor',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Executor',
        config: {
          target: { mode: 'fixed_agent', agentId: input.executorAgentId },
          // Native output allows one complete JSON block; surrounding prose or multiple blocks
          // remain invalid. The prompt still requests plain JSON for a consistent original final.
          // The injected requirement is deliberately NOT appended here: the executor must learn it
          // only from the round-scoped input main derives from the reviewer's reasons, which is what
          // makes the rework leg genuine rather than a prompt the executor was handed up front.
          promptTemplate: brief
            ? brief.executor + reviewCanaryReportPrompt(REVIEW_CANARY_DRAFT_FILE)
            : `First create exactly one file named ${REVIEW_CANARY_DRAFT_FILE} in the current ` +
              'directory whose entire contents are the draft object as compact JSON. Then reply with ' +
              'ONLY that same JSON object and nothing else: no prose, no markdown, no code fences. ' +
              'It must have exactly three keys: "title" and "body", describing one short reviewable ' +
              'draft in a sentence each, and "artifactPath", the path of the file you just created ' +
              'relative to the current working directory ' +
              `(exactly "${REVIEW_CANARY_DRAFT_FILE}", never an absolute path).` +
              ' Your round input (resolved by main from durable review evidence; revise accordingly): ' +
              '{{roundInput}}',
          bindings: { roundInput: { kind: 'review_round_input' } },
          // The product's own artifact handoff contract - the renderer definition builder emits
          // this same shape. A structured producer must name the file it wrote so main derives a
          // durable artifact reference from bytes it hashed, instead of inferring one from
          // provider event frames that not every provider emits.
          output: {
            mode: 'structured',
            ...(brief ? { source: 'artifact_json' } : {}),
            schema: {
              type: 'object',
              required: [
                'title',
                'body',
                WORKFLOW_ARTIFACT_PATH_FIELD,
                ...(brief ? ['draftSha256'] : [])
              ],
              properties: {
                title: { type: 'string' },
                body: { type: 'string' },
                ...(brief
                  ? { draftSha256: { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' } }
                  : {}),
                [WORKFLOW_ARTIFACT_PATH_FIELD]: { type: 'string' }
              },
              [WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG]: WORKFLOW_ARTIFACT_PATH_FIELD
            }
          },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'global-floating-terminal'
        }
      },
      {
        id: 'reviewer',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Reviewer',
        config: {
          target: { mode: 'fixed_agent', agentId: input.reviewerAgentId },
          promptTemplate: brief
            ? reviewCanaryAcknowledgementPrompt(brief.reviewer)
            : 'You are the independent reviewer. The draft under review is this JSON value: ' +
              '{{draft}} Reply with ONLY a JSON object and nothing else: no prose, no markdown, no ' +
              'code fences. It must have these keys: "decision" (exactly "accept" or "rework"), ' +
              '"receivedDraft" (the unchanged draft object with title/body/artifactPath; a nested object, ' +
              'never an escaped JSON string), and — when ' +
              'the decision is "rework" — "reasons" quoting the missing or failing requirement so ' +
              'main can hand it to the executor as the next round input. Do not call any tool (no ' +
              'web_fetch, web_search, terminal or file tools): judge the JSON value already given ' +
              'above.',
          bindings: { draft: { kind: 'node_output', nodeId: 'executor', port: 'result' } },
          output: {
            mode: 'structured',
            ...(brief ? { source: 'artifact_json' } : {}),
            schema: {
              type: 'object',
              required: ['decision', 'receivedDraft'],
              properties: {
                decision: { type: 'string', enum: ['accept', 'rework'] },
                receivedDraft: brief
                  ? REVIEW_CANARY_ACKNOWLEDGEMENT_SCHEMA
                  : { type: 'object', required: ['title', 'body', WORKFLOW_ARTIFACT_PATH_FIELD] },
                ...(brief
                  ? {
                      reasons: {
                        anyOf: [
                          { type: 'string', minLength: 1, maxLength: 10_000 },
                          {
                            type: 'array',
                            items: { type: 'string', minLength: 1, maxLength: 10_000 },
                            minItems: 1,
                            maxItems: 50
                          }
                        ]
                      }
                    }
                  : {})
              }
            }
          },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'global-floating-terminal'
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      ['start', 'executor'],
      ['executor', 'reviewer'],
      ['reviewer', 'end']
    ].map(([from, to]) => {
      if (!from || !to) {
        throw new Error('canary_review_edge_invalid')
      }
      return {
        id: `${from}-${to}`,
        source: { nodeId: from, port: from === 'start' ? 'output' : 'result' },
        target: { nodeId: to, port: 'input' }
      }
    })
  }
}

/** One real managed agent per role; the sessions are created by the caller on real adapters. */
export function reviewCanaryManagedAgent(input: {
  id: string
  system: 'codex' | 'grok'
  sessionId: string
  directory: string
}): ManagedAgentInstance {
  return {
    id: input.id,
    system: input.system,
    displayName: input.id,
    workspaceId: 'global-floating-terminal',
    workspacePath: input.directory,
    tabId: `review-canary-tab-${input.id}`,
    createdAt: new Date().toISOString(),
    lastOpenedAt: new Date().toISOString(),
    providerSession: {
      key: input.system === 'codex' ? 'session_id' : 'conversation_id',
      id: input.sessionId
    },
    providerSessionLifecycle: 'durable'
  }
}

/** One real provider session per role. The coordinator and executor share codex; the reviewer is grok. */
export async function createReviewCanarySessions(input: {
  adapters: Map<string, NativeSessionAdapter>
  directory: string
  coordinatorId: string
  executorId: string
  reviewerId: string
  reviewerModel: string
}): Promise<{
  coordinatorSessionId: string
  executorSessionId: string
  reviewerSessionId: string
}> {
  const created = await Promise.all([
    input.adapters.get('codex')!.createSession!({
      agent: 'codex',
      sessionId: '',
      managedAgentId: input.coordinatorId,
      cwd: input.directory
    }),
    input.adapters.get('codex')!.createSession!({
      agent: 'codex',
      sessionId: '',
      managedAgentId: input.executorId,
      cwd: input.directory
    }),
    input.adapters.get('grok')!.createSession!({
      agent: 'grok',
      sessionId: '',
      managedAgentId: input.reviewerId,
      cwd: input.directory,
      // Why: the reviewer's pinned model must reach session/new; without it the
      // Grok CLI launches on its own default and every reviewer turn records that
      // default, so a model-selection acceptance can never observe a change.
      model: input.reviewerModel
    })
  ])
  return {
    coordinatorSessionId: created[0]!.runtimeSessionId,
    executorSessionId: created[1]!.runtimeSessionId,
    reviewerSessionId: created[2]!.runtimeSessionId
  }
}

/** The one success record this probe emits; kept out of the entry script. */
export function reviewCanarySuccessPayload(input: {
  contractStatus: string
  executorProvider: string
  reviewerProvider: string
  coordinatorProvider: string
  sessionIds: readonly string[]
  reviewToolCalls: number
  nativeRunStatus: string | null
  deliveryRefId: string | null
  artifactSha256: string
  artifactBytes: number
  artifactDurableRefId: string | null
  artifactMediaType: string | null
  /** 0 for a round-0 accept; 1 when the run exercised the genuine rework leg. */
  reworkRounds: number
  round0DraftRefId: string | null
  round1DraftRefId: string | null
}) {
  return {
    status: 'ok',
    contractStatus: input.contractStatus,
    coordinatorProvider: input.coordinatorProvider,
    executorProvider: input.executorProvider,
    reviewerProvider: input.reviewerProvider,
    distinctSessions: new Set(input.sessionIds).size,
    reviewToolCalls: input.reviewToolCalls,
    nativeRunStatus: input.nativeRunStatus,
    deliveryRefId: input.deliveryRefId,
    artifactSha256: input.artifactSha256,
    artifactBytes: input.artifactBytes,
    artifactDurableRefId: input.artifactDurableRefId,
    artifactMediaType: input.artifactMediaType,
    reworkRounds: input.reworkRounds,
    round0DraftRefId: input.round0DraftRefId,
    round1DraftRefId: input.round1DraftRefId
  }
}

/** Failure record. Only protocol-shaped codes survive; arbitrary text is never echoed. */
export function reviewCanaryFailurePayload(input: {
  error: unknown
  promotionError: string | null
  dispatchDeliveryStatus: string | null
  toolCalls: readonly { agentId: string; tool: string }[]
}) {
  const message = input.error instanceof Error ? input.error.message : ''
  return {
    status: 'failed',
    code: /^[a-z_]+$/.test(message) ? message : 'canary_unconfirmed',
    promotionError: input.promotionError,
    dispatchDeliveryStatus: input.dispatchDeliveryStatus,
    toolCalls: input.toolCalls.map((entry) => `${entry.agentId}:${entry.tool}`)
  }
}
