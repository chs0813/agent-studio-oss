/** A call silent this long is treated as abandoned, so a lost final update cannot pin a process. */
export const ACP_OPEN_TOOL_CALL_STALE_MS = 30 * 60_000

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

/**
 * Tool calls an ACP agent started and has not finished, by id, with the time of their last update.
 * Why: Antigravity runs a long command in the background and ends its turn while it runs; closing
 * the idle-looking process then cancelled the command (step status 6) and the work was lost.
 */
export class AcpOpenToolCalls {
  private readonly open = new Map<string, number>()

  constructor(private readonly now: () => number = Date.now) {}

  observe(params: Record<string, unknown> | undefined): void {
    const nested = params?.update ?? params?.sessionUpdate
    const update = record(nested) ? nested : params
    const kind = update?.sessionUpdate ?? update?.type
    if ((kind !== 'tool_call' && kind !== 'tool_call_update') || !update) {
      return
    }
    if (typeof update.toolCallId !== 'string') {
      return
    }
    if (update.status === 'completed' || update.status === 'failed') {
      this.open.delete(update.toolCallId)
    } else {
      this.open.set(update.toolCallId, this.now())
    }
  }

  /** Whether a call is still running and was heard from recently. */
  running(): boolean {
    const now = this.now()
    for (const [id, at] of this.open) {
      if (now - at < ACP_OPEN_TOOL_CALL_STALE_MS) {
        return true
      }
      this.open.delete(id)
    }
    return false
  }

  clear(): void {
    this.open.clear()
  }
}
