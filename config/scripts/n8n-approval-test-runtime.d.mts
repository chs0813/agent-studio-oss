/** Narrow typing for the shared disposable original-engine test service. */
export function prepareApprovalRuntime(userDirectory: string): Promise<{
  baseUrl: string
  env: NodeJS.ProcessEnv
  read(executionId?: string): { id: string; status: string; data: unknown }
  start(): Promise<void>
  stop(): Promise<void>
  resume(decision: 'approved' | 'rejected'): Promise<{
    decision: 'approved' | 'rejected'
    executionId: string
    executionStatus: 'success' | 'error'
    invalidSignatureRefused: boolean
    replayRefused: boolean
    deliveryReached: boolean
  }>
}>
export function poll(
  read: () => boolean | Promise<boolean>,
  timeoutMs: number | null
): Promise<void>
