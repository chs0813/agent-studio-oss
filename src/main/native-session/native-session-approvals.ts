import { randomUUID } from 'node:crypto'
import type { NativeSessionApproval } from '../../shared/native-session-controls'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { decodeInboxAnswer } from '../../shared/native-session-inbox-answer'

/** Pending protocol requests, owned by their existing adapter/connection. */
export class NativeSessionApprovals {
  private readonly pending = new Map<
    string,
    {
      binding: NativeSessionBinding
      approval: NativeSessionApproval
      settle: (optionId: string | null) => void
    }
  >()

  constructor(
    private readonly changed: (binding: NativeSessionBinding, awaitingApproval: boolean) => void
  ) {}

  list(binding: NativeSessionBinding): NativeSessionApproval[] {
    return [...this.pending.values()]
      .filter(
        (entry) =>
          entry.binding.agent === binding.agent && entry.binding.sessionId === binding.sessionId
      )
      .map((entry) => entry.approval)
  }

  request(
    binding: NativeSessionBinding,
    approval: Omit<NativeSessionApproval, 'id'>
  ): Promise<string | null> {
    const id = randomUUID()
    return new Promise((resolve) => {
      this.pending.set(id, { binding, approval: { ...approval, id }, settle: resolve })
      this.changed(binding, true)
    })
  }

  /** Whether this connection still owns the request; answers must go to the process that asked. */
  holds(id: string): boolean {
    return this.pending.has(id)
  }

  respond(binding: NativeSessionBinding, id: string, optionId: string): void {
    const entry = this.pending.get(id)
    if (
      !entry ||
      entry.binding.agent !== binding.agent ||
      entry.binding.sessionId !== binding.sessionId ||
      !(
        entry.approval.options.some((option) => option.id === optionId) ||
        (entry.approval.answerForm &&
          decodeInboxAnswer(optionId, entry.approval.answerForm, entry.approval.options))
      )
    ) {
      throw new Error('native_approval_request_unavailable')
    }
    this.pending.delete(id)
    entry.settle(optionId)
    this.changed(entry.binding, this.list(entry.binding).length > 0)
  }

  cancel(sessionId?: string): void {
    for (const [id, entry] of this.pending) {
      if (sessionId !== undefined && entry.binding.sessionId !== sessionId) {
        continue
      }
      this.pending.delete(id)
      entry.settle(null)
      this.changed(entry.binding, this.list(entry.binding).length > 0)
    }
  }
}
