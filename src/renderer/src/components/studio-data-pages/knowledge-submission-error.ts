import { z } from 'zod'
import { translate } from '@/i18n/i18n'
const refusal = z.object({
  ok: z.literal(true),
  applied: z.literal(false),
  status: z.enum(['declined', 'expired', 'pending', 'approved']),
  approvalRef: z
    .string()
    .max(4096)
    .regex(/^studio:\/\/approval\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+$/)
    .refine((ref) => !/%(?![0-9a-f]{2})/i.test(ref))
})
const ownerCode = z.enum([
  'source_mismatch',
  'operator_decision_required',
  'studio_owner_unavailable'
])
const ownerFailure = z.object({ ok: z.literal(false), error: ownerCode })

/** Only owned catalog messages/codes and a validated native reference are public UI text. */
export function knowledgeSubmissionError(error: unknown): string {
  const generic = translate(
    'agentStudio.dataPages.knowledge.submitFailed',
    'Could not submit approval. Retry from the original record.'
  )
  const messages = {
    revisedBodyRequired: translate(
      'agentStudio.knowledgeReviewBridge.revisedBodyRequired',
      'Enter a non-empty revised body.'
    ),
    snapshotRequired: translate(
      'agentStudio.knowledgeReviewBridge.snapshotRequired',
      'Open and review the original source before approving.'
    ),
    sourceChanged: translate(
      'agentStudio.knowledgeReviewBridge.sourceChanged',
      'The reviewed source has changed. Refresh and review it again.'
    ),
    ownerUnavailable: translate(
      'agentStudio.knowledgeReviewBridge.ownerUnavailable',
      'The knowledge approval service is not ready.'
    ),
    declined: translate('agentStudio.knowledgeReviewBridge.declined', 'The review was declined.'),
    expired: translate(
      'agentStudio.knowledgeReviewBridge.expired',
      'The review expired. Review the original again.'
    ),
    pending: translate(
      'agentStudio.knowledgeReviewBridge.pending',
      'The review is awaiting a decision.'
    ),
    notApplied: translate(
      'agentStudio.knowledgeReviewBridge.notApplied',
      'The approval was recorded, but the requested knowledge state was not applied.'
    )
  }
  const codeMessages = {
    source_mismatch: messages.sourceChanged,
    operator_decision_required: messages.pending,
    studio_owner_unavailable: messages.ownerUnavailable
  }
  if (!(error instanceof Error)) {
    return generic
  }
  const native = refusal.safeParse(error.cause)
  const ref = native.success ? native.data.approvalRef : undefined
  const exact = Object.values(messages).find(
    (message) => error.message === message || (ref && error.message === `${message} ${ref}`)
  )
  if (exact) {
    return ref ? `${exact} ${ref}` : exact
  }
  if (native.success) {
    const message =
      native.data.status === 'approved' ? messages.notApplied : messages[native.data.status]
    return `${message} ${native.data.approvalRef}`
  }
  const caused = ownerFailure.safeParse(error.cause)
  if (caused.success) {
    return codeMessages[caused.data.error]
  }
  const prefix = `${generic}: `
  const code = ownerCode.safeParse(
    error.message.startsWith(prefix) ? error.message.slice(prefix.length) : undefined
  )
  return code.success ? codeMessages[code.data] : generic
}
