/** The workspace the dispatching pane sits in. */
import type { OrcaRuntimeService } from '../../orca-runtime'

export async function resolveDispatchCallerWorktreeId(
  runtime: Pick<OrcaRuntimeService, 'showTerminal'>,
  callerHandle: string
): Promise<string> {
  return (await runtime.showTerminal(callerHandle)).worktreeId
}
