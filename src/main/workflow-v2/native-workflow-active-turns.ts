import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'

/** One provider turn in flight, owned by exactly one node of one Workflow run. */
export type ActiveNativeWorkflowTurn = Readonly<{
  adapter: NativeSessionAdapter
  binding: NativeSessionBinding
}>

/**
 * Node-scoped registry of in-flight provider turns and their cancellation requests.
 *
 * Why a registry instead of the two raw collections it replaces: every method demands the
 * owning node, so no call site can fall back to the run-scoped key that let a second
 * node's turn overwrite the first. A run may keep several nodes in flight at once, and
 * cancelling one must never abort a sibling's session.
 */
export class NativeWorkflowTurnRegistry {
  private readonly turns = new Map<string, ActiveNativeWorkflowTurn>()
  private readonly cancellations = new Set<string>()

  /** Remember the turn one node just opened, replacing any stale entry for that node. */
  openTurn(workflowRunId: string, nodeId: string, turn: ActiveNativeWorkflowTurn): void {
    this.turns.set(turnKey(workflowRunId, nodeId), turn)
  }

  /** Forget one node's turn; the run's other nodes keep theirs. */
  closeTurn(workflowRunId: string, nodeId: string): void {
    this.turns.delete(turnKey(workflowRunId, nodeId))
  }

  /** The turn one node currently has in flight, if any. */
  findTurn(workflowRunId: string, nodeId: string): ActiveNativeWorkflowTurn | undefined {
    return this.turns.get(turnKey(workflowRunId, nodeId))
  }

  requestCancellation(workflowRunId: string, nodeId: string): void {
    this.cancellations.add(turnKey(workflowRunId, nodeId))
  }

  isCancellationRequested(workflowRunId: string, nodeId: string): boolean {
    return this.cancellations.has(turnKey(workflowRunId, nodeId))
  }

  /** A settled node leaves no request behind to fail a later attempt of its own. */
  clearCancellation(workflowRunId: string, nodeId: string): void {
    this.cancellations.delete(turnKey(workflowRunId, nodeId))
  }
}

/**
 * Key of one node's turn inside a run.
 *
 * Why the run id length is part of the key: an id is only bounded in length, never in
 * characters, so `('a:b', 'c')` and `('a', 'b:c')` would both read as `a:b:c` and one
 * run's cancel could abort another run's session. Prefixing the length keeps the two
 * distinct without restricting what an id may contain.
 */
function turnKey(workflowRunId: string, nodeId: string): string {
  return `${workflowRunId.length}:${workflowRunId}:${nodeId}`
}
