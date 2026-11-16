import { z } from 'zod'
import {
  N8nBusinessApprovalFeedbackSchema,
  N8nBusinessDecisionSchema,
  type N8nBusinessApprovalFeedback
} from '../../shared/workflow-n8n-execution-controls'
import { n8nBusinessApprovalPath } from './n8n-business-approval-address'
import { N8nExecutionSnapshotSchema } from './n8n-execution-snapshot'
import type { N8nBusinessDecision } from '../../shared/workflow-n8n-execution-controls'
import {
  N8nEngineUrlSchema,
  N8nWorkflowListSchema,
  N8nExecutionListSchema,
  N8nExecutionSummarySchema,
  N8nWorkflowCreateSchema,
  N8nWorkflowSummarySchema,
  N8nWorkflowDetailSchema,
  type N8nEngineApi
} from '../../shared/workflow-n8n-engine-types'

/** Public API transport only. n8n retains workflow definitions and execution state. */
export class N8nEngineClient {
  private readonly baseUrl: string
  constructor(
    baseUrl: string,
    private readonly apiKey: string,
    private readonly request: typeof fetch = fetch
  ) {
    this.baseUrl = N8nEngineUrlSchema.parse(baseUrl)
  }

  async listWorkflows(input: Parameters<N8nEngineApi['listWorkflows']>[0] = {}) {
    return z
      .object({ data: z.array(N8nWorkflowSummarySchema), nextCursor: z.string().nullable() })
      .parse(await this.call('/workflows', 'GET', undefined, N8nWorkflowListSchema.parse(input)))
  }

  async listTags(cursor?: string) {
    return z
      .object({
        data: z.array(z.object({ id: z.string().min(1).max(128), name: z.string() })),
        nextCursor: z.string().nullable()
      })
      .parse(await this.call('/tags', 'GET', undefined, { limit: 250, cursor }))
  }

  async createTag(name: string) {
    return z
      .object({ id: z.string().min(1).max(128), name: z.string() })
      .parse(
        await this.call('/tags', 'POST', { name: z.string().trim().min(1).max(24).parse(name) })
      )
  }

  async createWorkflow(input: Parameters<N8nEngineApi['createWorkflow']>[0]) {
    return N8nWorkflowSummarySchema.parse(
      await this.call('/workflows', 'POST', N8nWorkflowCreateSchema.parse(input))
    )
  }

  async saveWorkflowDraft(id: string, input: Parameters<N8nEngineApi['createWorkflow']>[0]) {
    return N8nWorkflowSummarySchema.parse(
      await this.call(
        `/workflows/${encodeURIComponent(z.string().min(1).parse(id))}`,
        'PUT',
        N8nWorkflowCreateSchema.parse(input),
        { publishIfActive: 'false' }
      )
    )
  }

  async installNativeBridgeCredential(credential: {
    id: string
    name: string
    type: 'httpHeaderAuth'
    data: { name: string; value: string }
  }) {
    const summary = z.object({
      id: z.string(),
      name: z.string(),
      type: z.literal('httpHeaderAuth')
    })
    const path = `/credentials/${encodeURIComponent(credential.id)}`
    let existing: unknown
    try {
      existing = await this.call(path, 'GET')
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'n8n_engine_http_404') {
        throw error
      }
      const created = summary.parse(await this.call('/credentials', 'POST', credential))
      if (created.id !== credential.id) {
        throw new Error('n8n_native_bridge_credential_identity_mismatch')
      }
      return created
    }
    const current = summary.parse(existing)
    if (current.id !== credential.id) {
      throw new Error('n8n_native_bridge_credential_identity_mismatch')
    }
    // Refresh the existing Studio bridge token, without altering provider/SaaS credentials.
    return summary.parse(await this.call(path, 'PATCH', { data: credential.data }))
  }

  async getWorkflow(id: string) {
    return N8nWorkflowDetailSchema.parse(
      await this.call(`/workflows/${encodeURIComponent(z.string().min(1).parse(id))}`, 'GET')
    )
  }

  async publishWorkflowVersion(id: string, versionId: string) {
    const workflow = N8nWorkflowSummarySchema.parse(
      await this.call(
        `/workflows/${encodeURIComponent(z.string().min(1).parse(id))}/publish`,
        'POST',
        { versionId: z.string().uuid().parse(versionId) }
      )
    )
    if (workflow.id !== id || !workflow.active || workflow.activeVersionId !== versionId) {
      throw new Error('n8n_workflow_published_version_mismatch')
    }
    return workflow
  }

  async getWorkflowVersion(id: string, versionId: string) {
    return N8nWorkflowCreateSchema.pick({ nodes: true, connections: true })
      .extend({ versionId: z.string(), workflowId: z.string() })
      .strip()
      .parse(
        await this.call(
          `/workflows/${encodeURIComponent(z.string().min(1).parse(id))}/${encodeURIComponent(z.string().uuid().parse(versionId))}`,
          'GET'
        )
      )
  }

  /** Publishing is asynchronous in n8n. CORS preflight resolves the registered POST without executing it. */
  async waitForWebhookRegistration(path: string): Promise<void> {
    const route = z
      .string()
      .regex(/^studio-automation-[a-zA-Z0-9-]{1,100}$/)
      .parse(path)
    const until = Date.now() + 15_000
    while (Date.now() < until) {
      let response: Response
      try {
        response = await this.request(`${this.baseUrl}/webhook/${route}`, {
          method: 'OPTIONS',
          redirect: 'error',
          signal: AbortSignal.timeout(1000),
          headers: { Origin: new URL(this.baseUrl).origin, 'Access-Control-Request-Method': 'POST' }
        })
      } catch {
        throw new Error('n8n_webhook_registration_unverifiable')
      }
      if (
        response.ok &&
        response.headers
          .get('access-control-allow-methods')
          ?.split(',')
          .some((method) => method.trim() === 'POST')
      ) {
        return
      }
      // Original n8n reports a not-yet-registered CORS lookup as 500 as well as 404.
      if (![404, 500].includes(response.status)) {
        throw new Error('n8n_webhook_registration_unverifiable')
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 200))
    }
    throw new Error('n8n_webhook_registration_unverifiable')
  }

  async triggerAutomation(path: string, token: string, body: unknown) {
    // Use the configured service only; never forward a bridge token to redirects or caller URLs.
    const route = z
      .string()
      .regex(/^studio-automation-[a-zA-Z0-9-]{1,100}$/)
      .parse(path)
    let response: Response
    try {
      response = await this.request(`${this.baseUrl}/webhook/${route}`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
    } catch {
      throw new Error('n8n_automation_delivery_unverifiable')
    }
    if (!response.ok) {
      throw new Error('n8n_automation_delivery_unverifiable')
    }
    try {
      return z
        .object({
          executionId: z.string().min(1),
          workflowId: z.string().min(1),
          intentId: z.string().min(1)
        })
        .strict()
        .parse(await response.json())
    } catch {
      throw new Error('n8n_automation_acknowledgement_unverifiable')
    }
  }

  async listExecutions(input: Parameters<N8nEngineApi['listExecutions']>[0] = {}) {
    return z
      .object({ data: z.array(N8nExecutionSummarySchema), nextCursor: z.string().nullable() })
      .parse(await this.call('/executions', 'GET', undefined, N8nExecutionListSchema.parse(input)))
  }

  async getExecution(id: string) {
    return N8nExecutionSummarySchema.parse(await this.call(this.executionPath(id), 'GET'))
  }

  async getExecutionSnapshot(id: string) {
    return N8nExecutionSnapshotSchema.parse(
      await this.call(this.executionPath(id), 'GET', undefined, { includeData: 'true' })
    )
  }

  async resumeBusinessApproval(
    id: string,
    link: string,
    decision: N8nBusinessDecision,
    feedback?: N8nBusinessApprovalFeedback
  ) {
    const url = new URL(link)
    const expected = new URL(`${this.baseUrl}/webhook-waiting/${encodeURIComponent(id)}`)
    if (
      url.origin !== expected.origin ||
      !n8nBusinessApprovalPath(url.pathname, expected.pathname) ||
      url.username ||
      url.password ||
      url.hash ||
      !url.searchParams.get('signature')
    ) {
      throw new Error('n8n_business_approval_resume_url_invalid')
    }
    const response = await this.request(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        decision: N8nBusinessDecisionSchema.parse(decision),
        ...(feedback === undefined ? {} : N8nBusinessApprovalFeedbackSchema.parse(feedback))
      })
    }).catch(() => {
      throw new Error('n8n_business_approval_response_unverifiable')
    })
    if (!response.ok) {
      throw new Error(`n8n_business_approval_http_${response.status}`)
    }
  }

  async stopExecution(id: string) {
    z.object({ status: z.string(), mode: z.string(), finished: z.boolean() }).parse(
      await this.call(`${this.executionPath(id)}/stop`, 'POST')
    )
    // The public stop response omits the execution identity. Read the original
    // execution afterward; don't manufacture a terminal summary from the command.
    return this.getExecution(id)
  }

  async retryExecution(id: string, loadWorkflow: boolean) {
    return N8nExecutionSummarySchema.parse(
      await this.call(`${this.executionPath(id)}/retry`, 'POST', {
        loadWorkflow: z.boolean().parse(loadWorkflow)
      })
    )
  }

  private executionPath(id: string): string {
    return `/executions/${encodeURIComponent(z.string().min(1).parse(id))}`
  }

  private async call(
    route: string,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    body?: unknown,
    query: Record<string, string | number | undefined> = {}
  ): Promise<unknown> {
    const url = new URL(`${this.baseUrl}/api/v1${route}`)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value))
      }
    }
    let response: Response
    try {
      response = await this.request(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: {
          'X-N8N-API-KEY': this.apiKey,
          ...(body === undefined ? {} : { 'content-type': 'application/json' })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    } catch {
      // Transport errors can contain auth headers; expose only the bounded status.
      throw new Error('n8n_engine_unreachable')
    }
    if (!response.ok) {
      throw new Error(`n8n_engine_http_${response.status}`)
    }
    return response.json()
  }
}
