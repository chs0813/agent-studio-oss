import {
  pruneRetiredPtyIncarnations,
  type RetiredPtyIncarnation
} from '../../shared/retired-pty-incarnations'

const REMOTE_FOREGROUND_TOMBSTONE_RETENTION_MS = 2_000

/** Short-lived exit evidence so a late remote foreground probe of the same incarnation still resolves. */
export class TerminalHostRetiredIncarnations {
  private readonly records = new Map<string, RetiredPtyIncarnation>()

  retire(
    sessionId: string,
    session: { incarnationId: string; exitCode: number | null } | undefined
  ): void {
    if (!session) {
      return
    }
    pruneRetiredPtyIncarnations(this.records)
    this.records.set(sessionId, {
      incarnationId: session.incarnationId,
      code: session.exitCode ?? 0,
      expiresAt: Date.now() + REMOTE_FOREGROUND_TOMBSTONE_RETENTION_MS
    })
  }

  /** The unexpired record for this id, after dropping expired ones. */
  current(sessionId: string): RetiredPtyIncarnation | undefined {
    pruneRetiredPtyIncarnations(this.records)
    return this.records.get(sessionId)
  }
}
