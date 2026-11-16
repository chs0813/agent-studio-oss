import { n8nAgentTaskRequestKey, validateN8nNativeTaskAdmission } from './n8n-native-task-attempt'
export { n8nAgentTaskRequestKey } from './n8n-native-task-attempt'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { N8nAutomationAdmissionRefusal } from './n8n-automation-admission-refusal'
import {
  prepareN8nWorkflowAdmission,
  prepareN8nWorkflowText,
  type N8nWorkflowTextPreparer
} from './n8n-workflow-native-admission'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { N8nReviewNativeAdmission } from './n8n-review-native-admission'
import type {
  NativeChatQueueItem,
  NativeChatQueueSnapshot
} from '../../shared/native-chat-message-queue'

const boundedId = z.string().trim().min(1).max(200)
const taskText = z
  .string()
  .min(1)
  .max(256_000)
  .refine((text) => text.trim().length > 0)
export const N8nAgentTaskIdentitySchema = z
  .object({
    executionId: boundedId,
    /** New flows capture their engine owner; legacy admitted tasks keep their original keys. */
    engineConnectionId: boundedId.optional(),
    nodeId: boundedId,
    requestId: boundedId,
    managedAgentId: boundedId
  })
  .strict()
export const N8nAgentTaskSubmissionSchema = N8nAgentTaskIdentitySchema.extend({
  text: taskText,
  automationOrigin: z
    .object({ intentId: boundedId, workflowId: boundedId, versionId: boundedId })
    .strict()
    .optional(),
  reviewOrigin: z.object({ intentId: boundedId, workflowRunId: boundedId }).strict().optional(),
  workflowOrigin: z.object({ intentId: boundedId, workflowRunId: boundedId }).strict().optional()
})
  .strict()
  .refine(
    (request) =>
      [request.automationOrigin, request.reviewOrigin, request.workflowOrigin].filter(Boolean)
        .length <= 1,
    {
      message: 'n8n_native_origin_conflict'
    }
  )
  .transform((request) =>
    request.reviewOrigin || request.workflowOrigin
      ? request
      : { ...request, text: request.text.trim() }
  )

export type N8nAgentTaskIdentity = z.infer<typeof N8nAgentTaskIdentitySchema>
export type N8nAgentTaskSubmission = z.infer<typeof N8nAgentTaskSubmissionSchema>
export type N8nNativeAgentTaskDependencies = {
  /** Stable configured connection identity; n8n execution IDs are local to that service. */
  connectionId: string
  verifyAutomationOrigin?: (
    request: z.infer<typeof N8nAgentTaskSubmissionSchema>
  ) => Promise<NativeSessionBinding | void>
  reviewAdmission?: Pick<N8nReviewNativeAdmission, 'prepare' | 'recordAccepted'>
  workflowAdmission?: (
    request: N8nAgentTaskSubmission
  ) => Promise<{ binding: NativeSessionBinding; text?: string; easelOutputDirectory?: string }>
  prepareWorkflowText?: N8nWorkflowTextPreparer
  findAccepted: (managedAgentId: string, key: string) => Promise<NativeChatQueueItem | null>
  findAttempt: (
    managedAgentId: string,
    key: string,
    itemId?: string
  ) => Promise<NativeChatQueueItem | null>
  /** Used only for new admission; persisted queue bindings own accepted tasks. */
  resolveBinding: (managedAgentId: string) => Promise<NativeSessionBinding>
  getQueue: (binding: NativeSessionBinding) => Promise<NativeChatQueueSnapshot>
  send: (
    binding: NativeSessionBinding,
    text: string,
    clientRequestId: string,
    options?: { frozenBinding: true; isolatedSession?: true }
  ) => Promise<{ ok: true; queueItemId?: string } | { ok: false; error: string }>
}

/** Engine execution IDs are local to their service; bridge and engine identities keep them separate. */
export function n8nNativeExecutionKey(
  connectionId: string,
  executionId: string,
  engineConnectionId?: string
): string {
  return `n8n:${createHash('sha256')
    .update(
      JSON.stringify([
        boundedId.parse(connectionId),
        ...(engineConnectionId ? [boundedId.parse(engineConnectionId)] : []),
        boundedId.parse(executionId)
      ])
    )
    .digest('hex')}`
}

/** The native queue remains the submission and terminal-state owner. */
export class N8nNativeAgentTasks {
  private readonly connectionId: string

  constructor(private readonly deps: N8nNativeAgentTaskDependencies) {
    this.connectionId = boundedId.parse(deps.connectionId)
  }

  executionKey(executionId: string, engineConnectionId?: string): string {
    return n8nNativeExecutionKey(this.connectionId, executionId, engineConnectionId)
  }

  async submit(input: unknown): Promise<NativeChatQueueItem> {
    const request = N8nAgentTaskSubmissionSchema.parse(input)
    const workflow = request.workflowOrigin
      ? await prepareN8nWorkflowAdmission(request, this.connectionId, this.deps.workflowAdmission)
      : null
    // Only the existing source owner can add verified feedback; it is never a caller field.
    let text = workflow?.text === undefined ? request.text : taskText.parse(workflow.text)
    const key = n8nAgentTaskRequestKey(request, this.connectionId)
    const existing = await this.accepted(request, key)
    if (existing) {
      this.assertWorkflowBinding(existing, workflow?.binding)
      if (existing.text !== text) {
        text = taskText.parse(
          await prepareN8nWorkflowText(this.deps, existing.binding, text, workflow)
        )
      }
      if (existing.text !== text) {
        throw new Error('n8n_agent_task_request_conflict')
      }
      // Unknown is deliberately returned unchanged: it never authorizes another send.
      await this.recordReviewAdmission(request, existing)
      return existing
    }
    let automationBinding: NativeSessionBinding | void = undefined
    if (request.automationOrigin) {
      try {
        if (!this.deps.verifyAutomationOrigin) {
          throw new Error('n8n_automation_admission_unavailable')
        }
        automationBinding = await this.deps.verifyAutomationOrigin(request)
        if (automationBinding && automationBinding.managedAgentId !== request.managedAgentId) {
          throw new Error('n8n_automation_agent_mismatch')
        }
      } catch (error) {
        const {
          text: _text,
          automationOrigin: _origin,
          reviewOrigin: _review,
          workflowOrigin: _workflow,
          ...identity
        } = request
        const code =
          error instanceof Error && /^n8n_[a-z_]{1,100}$/.test(error.message)
            ? error.message
            : 'n8n_automation_execution_unverifiable'
        throw new N8nAutomationAdmissionRefusal(code, this.connectionId, identity)
      }
    }
    const review = request.reviewOrigin ? await this.prepareReviewAdmission(request) : null
    const binding =
      review?.binding ??
      workflow?.binding ??
      automationBinding ??
      (await this.binding(request.managedAgentId))
    text = taskText.parse(await prepareN8nWorkflowText(this.deps, binding, text, workflow))
    if (await this.find(binding, key)) {
      // A concurrent admission may finish after the first durable lookup.
      const accepted = await this.accepted(request, key)
      if (!accepted) {
        throw new Error('n8n_agent_task_accepted_receipt_unverifiable')
      }
      this.assertWorkflowBinding(accepted, workflow?.binding ?? (automationBinding || undefined))
      if (accepted.text !== text) {
        throw new Error('n8n_agent_task_request_conflict')
      }
      await this.recordReviewAdmission(request, accepted)
      return accepted
    }
    const result =
      review || workflow || automationBinding
        ? await this.deps.send(binding, text, key, {
            frozenBinding: true,
            ...(review?.isolatedSession || automationBinding
              ? { isolatedSession: true as const }
              : {})
          })
        : await this.deps.send(binding, text, key)
    if (!result.ok) {
      throw new Error(result.error)
    }
    const item = await this.accepted(request, key)
    if (!item || !result.queueItemId || item.id !== result.queueItemId) {
      throw new Error('n8n_agent_task_receipt_unverifiable')
    }
    this.assertWorkflowBinding(item, workflow?.binding ?? (automationBinding || undefined))
    await this.recordReviewAdmission(request, item)
    return item
  }

  private assertWorkflowBinding(item: NativeChatQueueItem, binding?: NativeSessionBinding) {
    if (binding && !isDeepStrictEqual(item.binding, binding)) {
      throw new Error('n8n_workflow_accepted_binding_mismatch')
    }
  }

  private async prepareReviewAdmission(request: z.infer<typeof N8nAgentTaskSubmissionSchema>) {
    try {
      if (!this.deps.reviewAdmission) {
        throw new Error('n8n_review_admission_unavailable')
      }
      return await this.deps.reviewAdmission.prepare(request)
    } catch (error) {
      // Preserve diagnostic shape, never provider messages, credentials or input values.
      console.warn(
        '[n8n.review.admission]',
        JSON.stringify({
          errorType:
            error instanceof z.ZodError
              ? 'ZodError'
              : error instanceof TypeError
                ? 'TypeError'
                : 'Error',
          causeCode:
            error instanceof Error && /^(?:n8n|workflow)_[a-z_]{1,100}$/.test(error.message)
              ? error.message
              : undefined,
          validation:
            error instanceof z.ZodError
              ? error.issues.slice(0, 4).map((issue) => ({
                  code: issue.code,
                  path: issue.path
                    .slice(0, 8)
                    .map((key) =>
                      typeof key === 'number'
                        ? key
                        : typeof key === 'string' && /^[a-zA-Z0-9_]{1,60}$/.test(key)
                          ? key
                          : '<field>'
                    )
                }))
              : undefined
        })
      )
      const {
        text: _text,
        automationOrigin: _automation,
        reviewOrigin: _review,
        ...identity
      } = request
      const code =
        error instanceof Error && /^n8n_[a-z_]{1,100}$/.test(error.message)
          ? error.message
          : 'n8n_review_execution_unverifiable'
      throw new N8nAutomationAdmissionRefusal(code, this.connectionId, identity)
    }
  }
  private async recordReviewAdmission(
    request: z.infer<typeof N8nAgentTaskSubmissionSchema>,
    item: NativeChatQueueItem
  ) {
    if (request.reviewOrigin && !this.deps.reviewAdmission) {
      throw new Error('n8n_review_admission_unavailable')
    }
    await this.deps.reviewAdmission?.recordAccepted(request, item)
  }

  async status(input: unknown, itemId?: string): Promise<NativeChatQueueItem | null> {
    const identity = N8nAgentTaskIdentitySchema.parse(input)
    const item = await this.accepted(identity, n8nAgentTaskRequestKey(identity, this.connectionId))
    return item
      ? this.deps.findAttempt(
          identity.managedAgentId,
          n8nAgentTaskRequestKey(identity, this.connectionId),
          itemId
        )
      : null
  }

  private async accepted(
    identity: N8nAgentTaskIdentity,
    key: string
  ): Promise<NativeChatQueueItem | null> {
    return validateN8nNativeTaskAdmission(
      await this.deps.findAccepted(identity.managedAgentId, key),
      key,
      identity.managedAgentId
    )
  }

  private async binding(managedAgentId: string): Promise<NativeSessionBinding> {
    const binding = await this.deps.resolveBinding(managedAgentId)
    if (binding.managedAgentId !== managedAgentId || !binding.sessionId || !binding.cwd) {
      throw new Error('n8n_agent_task_binding_mismatch')
    }
    return binding
  }

  private async find(
    binding: NativeSessionBinding,
    key: string
  ): Promise<NativeChatQueueItem | null> {
    const snapshot = await this.deps.getQueue(binding)
    if (
      snapshot.binding.agent !== binding.agent ||
      snapshot.binding.sessionId !== binding.sessionId ||
      snapshot.binding.managedAgentId !== binding.managedAgentId ||
      snapshot.binding.agentInstanceId !== binding.agentInstanceId ||
      snapshot.binding.cwd !== binding.cwd
    ) {
      throw new Error('n8n_agent_task_queue_scope_mismatch')
    }
    return snapshot.items.find((item) => item.idempotencyKey === key) ?? null
  }
}
