import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { readAgentSecret } from '../rate-limits/agent-secrets-env'
import { ExternalParametersSchema, type ExternalTask } from './external-agent-contract'
import type { ExternalTaskStore } from './external-task-store'
import { externalHash } from './external-task-store'

type Credentials = { url: string; key: string }
type Send = (url: string, init: RequestInit) => Promise<{ status: number }>
export function readGrokbotCredentials(): Credentials | null {
  const url = readAgentSecret('STUDIO_GROKBOT_WEBHOOK_URL')
  const key = readAgentSecret('STUDIO_GROKBOT_WEBHOOK_KEY')
  if (!url || !key) {
    return null
  }
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? { url, key }
      : null
  } catch {
    return null
  }
}

/** Called only with a frozen, approved attempt; approvals remain owned by WP16. */
export class ExternalTaskDispatcher {
  constructor(
    private readonly store: ExternalTaskStore,
    private readonly deps: {
      credentials: () => Credentials | null
      callbackOrigin: () => string | null
      parameters: () => unknown
      send?: Send
    }
  ) {}

  async dispatch(id: string): Promise<ExternalTask> {
    const previous = this.store.get(id)
    if (!previous) {
      throw new Error('external_task_missing')
    }
    if (previous.status !== 'queued') {
      return previous
    }
    const limits = ExternalParametersSchema.parse(this.deps.parameters())
    const credentials = this.deps.credentials()
    const origin = this.deps.callbackOrigin()
    if (!credentials || !origin) {
      return (
        this.store.transition(id, ['queued'], 'not_sent', 'external_not_configured') ?? previous
      )
    }
    const endpoint = new URL(credentials.url)
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      return (
        this.store.transition(id, ['queued'], 'not_sent', 'external_invalid_webhook') ?? previous
      )
    }
    const token = randomBytes(32).toString('base64url')
    const claimed = this.store.claim(id, externalHash(token), limits.externalDispatchPerHour)
    if (!claimed || claimed.status !== 'sending') {
      return claimed ?? this.store.get(id) ?? previous
    }
    let status: 'accepted' | 'not_sent' | 'unknown' = 'unknown'
    let reason = 'external_transport_uncertain'
    try {
      const response = await (this.deps.send ?? fetch)(credentials.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(limits.externalWebhookTimeoutSeconds * 1000),
        headers: { authorization: `Bearer ${credentials.key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          studio: 'agent-studio',
          request_id: id,
          task: claimed.task,
          context: claimed.context,
          deadline: claimed.deadlineAt,
          reply: {
            url: `${origin}/v1/external/tasks/${id}/result`,
            token,
            format: {
              status: 'completed|failed|needs_input',
              summary: '',
              content: '',
              artifacts: []
            }
          }
        })
      })
      if (response.status === 200) {
        status = 'accepted'
        reason = 'external_webhook_accepted'
      } else if (response.status >= 400 && response.status < 500) {
        status = 'not_sent'
        reason = 'external_webhook_rejected'
      } else {
        reason = 'external_webhook_uncertain'
      }
    } catch (error) {
      const code = z.object({ cause: z.object({ code: z.string() }).optional() }).safeParse(error)
      if (
        code.success &&
        ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'].includes(
          code.data.cause?.code ?? ''
        )
      ) {
        status = 'not_sent'
        reason = 'external_connection_not_established'
      }
    }
    // A callback may arrive before the webhook response; it owns the terminal state.
    return this.store.transition(id, ['sending'], status, reason) ?? this.store.get(id) ?? claimed
  }
}
