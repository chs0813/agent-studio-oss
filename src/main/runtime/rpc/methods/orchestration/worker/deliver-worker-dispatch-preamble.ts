import type { RuntimeTerminalSend } from '../../../../../../shared/runtime-terminal-contracts'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { buildDispatchPreamble } from '../../../../orchestration/preamble'

/** Hands a started worker the dispatch preamble through its agent terminal. */
export async function deliverWorkerDispatchPreamble(args: {
  runtime: OrcaRuntimeService
  terminalHandle: string
  dispatchId: string
  dispatchDepth: number
  taskId: string
  taskSpec: string
  coordinatorHandle: string
  dispatchCapability: string
  devMode: boolean | undefined
  requestId: string
}): Promise<RuntimeTerminalSend['prompt']> {
  const { runtime, terminalHandle } = args
  const preamble = buildDispatchPreamble({
    // Depth only: resolving the caller's worktree is what lets a worker dispatch sub-workers.
    canDispatchSubWorkers: args.dispatchDepth < runtime.getNestedWorkerMaxDepth(),
    taskId: args.taskId,
    dispatchId: args.dispatchId,
    taskSpec: args.taskSpec,
    coordinatorHandle: args.coordinatorHandle,
    workerHandle: terminalHandle,
    dispatchCapability: args.dispatchCapability,
    devMode: args.devMode,
    cliCommand: runtime.getTerminalOrchestrationCliCommand(terminalHandle)
  })
  return (
    await runtime.sendTerminalAgentPrompt(terminalHandle, preamble, {
      acceptQueued: true,
      observationTimeoutMs: 0,
      requestId: args.requestId
    })
  ).prompt
}
