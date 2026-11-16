/**
 * Lets the places that accept a message ask the quota recovery monitor to look now. The monitor
 * lives in the Room runtime and the senders in the chat queue, with no shared owner to pass it
 * through, so the running monitor registers itself here.
 */
let nudge: (() => void) | null = null

export function setQuotaRecoveryNudge(next: (() => void) | null): void {
  nudge = next
}

/** A message was just sent; a held account may have come back. Does nothing without a monitor. */
export function nudgeQuotaRecovery(): void {
  nudge?.()
}
