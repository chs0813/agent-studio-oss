import { useState } from 'react'

export function nextRevealedTerminalTabIds(
  revealed: ReadonlySet<string>,
  activeTerminalId: string | null,
  open: boolean
): ReadonlySet<string> {
  if (!open || activeTerminalId === null || revealed.has(activeTerminalId)) {
    return revealed
  }
  return new Set(revealed).add(activeTerminalId)
}

// Why: the panel stays mounted while closed, so mounting every saved tab spawned a
// login shell per tab whenever the daemon restarted. A tab mounts once the user has
// seen it in the open panel and then stays mounted so its scrollback survives.
export function useFloatingRevealedTerminalTabIds(
  activeTerminalId: string | null,
  open: boolean
): ReadonlySet<string> {
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set())
  const next = nextRevealedTerminalTabIds(revealed, activeTerminalId, open)
  if (next !== revealed) {
    setRevealed(next)
  }
  return next
}
