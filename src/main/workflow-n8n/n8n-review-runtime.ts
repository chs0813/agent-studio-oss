import type { N8nProcessRuntime } from '../startup/n8n-process-runtime'
import type { N8nReviewAdmission } from './n8n-review-native-admission-types'
import type { N8nAgentTaskSubmission } from './n8n-native-agent-task'

/** Existing process owners supply transport; the review owner does not start another bridge. */
export type N8nReviewRuntime = {
  ready: Promise<void>
  startupError: string | null
  connection: Pick<
    N8nProcessRuntime['connection'],
    'status' | 'client' | 'verifiedNativeEngineIdentities'
  >
  host: Pick<
    N8nProcessRuntime['host'],
    'status' | 'credentialForN8n' | 'readTask' | 'cancelTask'
  > & {
    ensureCallbackReady?: () => Promise<void>
    setReviewAdmissionVerifier(
      verify: (request: N8nAgentTaskSubmission) => Promise<N8nReviewAdmission>
    ): void
    setReviewEvidenceObserver(observe: (runId: string) => void): void
  }
}
