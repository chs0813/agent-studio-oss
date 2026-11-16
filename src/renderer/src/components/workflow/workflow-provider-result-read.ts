import type { ResultRef } from '../../../../shared/agent-studio/collaboration-kernel-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

const READ_ONLY_TRANSCRIPT_PROVIDERS = new Set(['claude', 'codex', 'grok'])

export type WorkflowProviderResultRead =
  | { ok: true; text: string }
  | {
      ok: false
      reason: 'unsupported' | 'identity_changed' | 'read_failed' | 'message_not_found'
    }

function ownerMatchesReference(
  owner: ManagedAgentInstance | undefined,
  reference: Extract<ResultRef, { kind: 'provider_message' }>
): boolean {
  return Boolean(
    owner &&
    owner.id === reference.ownerAgentId &&
    owner.system === reference.provider &&
    owner.providerSession?.id === reference.sessionId
  )
}

/** Read one exact provider-authored result from the existing transcript
 * consumer. Hermes/OpenClaw are withheld because their readSession fallback
 * may resume an ACP session; this action must remain local and read-only. */
export async function readWorkflowProviderResult(
  reference: ResultRef,
  owner: ManagedAgentInstance
): Promise<WorkflowProviderResultRead> {
  if (reference.kind !== 'provider_message' || !ownerMatchesReference(owner, reference)) {
    return { ok: false, reason: 'unsupported' }
  }
  try {
    // The workflow page can be opened without mounting AgentSessionDirectory,
    // so its renderer-only registry cache is not an identity authority. Fence
    // both sides of the transcript await with the main-process durable store.
    const ownerBeforeRead = (await window.api.managedAgents.list()).find(
      (candidate) => candidate.id === owner.id
    )
    if (!ownerMatchesReference(ownerBeforeRead, reference)) {
      return { ok: false, reason: 'identity_changed' }
    }
    const materialized = await window.api.workflow.readResultMaterialization(reference)
    const ownerAfterMaterialization = (await window.api.managedAgents.list()).find(
      (candidate) => candidate.id === owner.id
    )
    if (!ownerMatchesReference(ownerAfterMaterialization, reference)) {
      return { ok: false, reason: 'identity_changed' }
    }
    if (materialized !== null) {
      return { ok: true, text: materialized }
    }
    if (!READ_ONLY_TRANSCRIPT_PROVIDERS.has(reference.provider)) {
      return { ok: false, reason: 'unsupported' }
    }
    // Do not forward providerSession.transcriptPath here. The general Native Chat
    // resolver intentionally trusts an existing hook path even when Claude's
    // filename differs from sessionId; ResultRef preview needs stronger identity
    // and therefore uses only the provider's bounded session-id resolver.
    const result = await window.api.nativeChat.readSession(
      reference.provider,
      reference.sessionId,
      1000
    )
    const ownerAfterRead = (await window.api.managedAgents.list()).find(
      (candidate) => candidate.id === owner.id
    )
    if (!ownerMatchesReference(ownerAfterRead, reference)) {
      return { ok: false, reason: 'identity_changed' }
    }
    if ('error' in result) {
      return { ok: false, reason: 'read_failed' }
    }
    const message = result.messages.find(
      (candidate) =>
        candidate.id === reference.messageId &&
        candidate.role === 'assistant' &&
        candidate.source === 'transcript'
    )
    if (!message) {
      return { ok: false, reason: 'message_not_found' }
    }
    const text = message.blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n\n')
    return { ok: true, text }
  } catch {
    return { ok: false, reason: 'read_failed' }
  }
}

export function canReadWorkflowProviderResult(reference: ResultRef): boolean {
  // Every provider can have a Task Bus materialization; provider-specific
  // restrictions apply only to the legacy transcript fallback after click.
  return reference.kind === 'provider_message'
}
