import type { UnifiedSessionEntry } from './types'

/** Only explicit ephemeral provenance or a full harness envelope is hidden by default. */
export function isSyntheticProbeSession(
  session: Pick<UnifiedSessionEntry, 'focusSource' | 'title'>
): boolean {
  if (session.focusSource === 'task_ephemeral') {
    return true
  }
  const title = session.title?.trim() ?? ''
  return (
    (title.startsWith('=== SYSTEM CONTEXT ===') &&
      title.includes('=== CONVERSATION HISTORY ===')) ||
    /^(?:仅回复|Reply (?:only|exactly))\s+STUDIO_[A-Z0-9_]+/i.test(title)
  )
}
