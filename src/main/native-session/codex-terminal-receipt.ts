import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'

type PendingReceipt = {
  turnId?: string
  terminalEvents: Map<string, NativeSessionEvent>
  resolve?: (result: { turnId: string }) => void
  reject?: (error: Error) => void
}

/** Correlates one serialized Codex turn with its provider terminal notification. */
export class CodexTerminalReceiptTracker {
  private readonly pending = new Map<string, PendingReceipt>()

  async wait(
    sessionId: string,
    start: () => Promise<{ turnId: string }>
  ): Promise<{ turnId: string }> {
    if (this.pending.has(sessionId)) {
      throw new Error('Codex session is already waiting for a terminal turn receipt')
    }
    const pending: PendingReceipt = { terminalEvents: new Map() }
    this.pending.set(sessionId, pending)
    try {
      const { turnId } = await start()
      pending.turnId = turnId
      const terminal = pending.terminalEvents.get(turnId)
      if (terminal) {
        return resolveTerminalReceipt(terminal)
      }
      return await new Promise<{ turnId: string }>((resolve, reject) => {
        pending.resolve = resolve
        pending.reject = reject
      })
    } finally {
      if (this.pending.get(sessionId) === pending) {
        this.pending.delete(sessionId)
      }
    }
  }

  complete(sessionId: string, event: NativeSessionEvent): void {
    const pending = this.pending.get(sessionId)
    const lifecycle = event.lifecycle
    if (!pending || !lifecycle) {
      return
    }
    pending.terminalEvents.set(lifecycle.turnId, event)
    if (pending.turnId !== lifecycle.turnId || !pending.resolve || !pending.reject) {
      return
    }
    try {
      pending.resolve(resolveTerminalReceipt(event))
    } catch (error) {
      pending.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }

  rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject?.(error)
    }
    this.pending.clear()
  }
}

function resolveTerminalReceipt(event: NativeSessionEvent): { turnId: string } {
  const lifecycle = event.lifecycle
  if (!lifecycle || lifecycle.state !== 'completed') {
    throw new Error(event.error ?? 'Codex turn was interrupted before completion')
  }
  return { turnId: lifecycle.turnId }
}
