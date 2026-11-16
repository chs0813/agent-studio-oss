import { isTerminalN8nExecution } from '../../shared/workflow-n8n-execution-controls'

type Launch = {
  workflowRunId: string
  connectionId: string
  bridge: { connectionId: string }
  executionId?: string
  terminalExecution?: { id: string; status: string }
}

/** Uses original launch facts and original execution reads; it never retries external work. */
export async function recoverN8nCallbackHost(input: {
  connectionId: string
  pendingNativeWork: boolean
  limit: number
  ensureReady: () => Promise<void>
  journal?: { listForRecovery(limit: number): Launch[]; get(id: string): Launch | null }
  verify: (launch: Launch) => Promise<unknown>
}): Promise<void> {
  if (input.pendingNativeWork) {
    await input.ensureReady()
    return
  }
  const limit = input.limit
  const launches = input.journal?.listForRecovery(limit + 1) ?? []
  for (const launch of launches.slice(0, limit)) {
    if (launch.bridge.connectionId !== input.connectionId) {
      throw new Error('n8n_callback_recovery_owner_mismatch')
    }
    if (launch.executionId) {
      try {
        await input.verify(launch)
      } catch {
        /* Disconnection leaves the original task unverifiable. */
      }
    }
    const current = input.journal?.get(launch.workflowRunId)
    const terminal = current?.terminalExecution
    if (!terminal || terminal.id !== current?.executionId || !isTerminalN8nExecution(terminal)) {
      await input.ensureReady()
      return
    }
  }
  if (launches.length > limit) {
    await input.ensureReady()
  }
}
